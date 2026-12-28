import { timingSafeEqual } from 'node:crypto';
import type {
  AcceptInviteRequest,
  ActorSessionDto,
  AdminResetPasswordRequest,
  BootstrapOwnerRequest,
  ChangeOwnPasswordRequest,
  CreateStaffUserRequest,
  InvitePreviewDto,
  LoginAttemptDto,
  LoginRequest,
  MfaConfirmSetupRequest,
  MfaDisableRequest,
  MfaRegenerateRecoveryRequest,
  MfaStatusDto,
  MfaVerifyLoginRequest,
  RevokeUserSessionsRequest,
  UpdateOwnProfileRequest,
  UpdateUserRolePermissionsRequest,
  UserAccountDetailDto,
  UserAccountProfileDto,
  UserRoleSummaryDto,
  UserSessionDto,
} from '@shared/contracts';
import {
  AppError,
  asLocalDate,
  authorizeAnyPermission,
  hasPermission,
  type Clock,
  type IdGenerator,
  type OrgContext,
  type OrgRole,
  type PermissionCapability,
} from '@shared/kernel';
import { buildPaginatedResult, type PaginatedResult, type PaginationParams, type UnitOfWork } from '@shared/persistence';
import { validateSafeUpload } from '@shared/security/file-upload';
import { evaluatePasswordStrength } from '@shared/security/password-policy';
import { resolveEffectivePermissions } from '@shared/security/permissions';
import { parseUserAgentSummary } from '@shared/security/user-agent';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type {
  MfaConfiguration,
  MfaRecoveryCode,
  User,
  UserSession,
} from '../domain/identity';
import type { IdentityRepository, LoginAttemptFilter } from '../repository/identity.repository';
import type { PasswordHasherPort, TokenUtilsPort, TotpServicePort } from './ports';

export interface AuthSessionResult {
  readonly mfaRequired?: false;
  readonly actor: ActorSessionDto;
  readonly signedToken: string;
  readonly tabToken: string;
  readonly expiresAt: Date;
}

export interface MfaChallengeResult {
  readonly mfaRequired: true;
  readonly mfaChallengeToken: string;
  readonly expiresAt: Date;
}

export type LoginOutcomeResult = AuthSessionResult | MfaChallengeResult;

export interface CreateUserResult {
  readonly user: UserRoleSummaryDto;
  readonly temporaryPasswordOnce?: string;
}

export interface ResetPasswordResult {
  readonly user: UserRoleSummaryDto;
  readonly temporaryPasswordOnce?: string;
  readonly sessionsRevoked: boolean;
}

const RESTRICTED_NON_OWNER_CAPABILITIES: ReadonlySet<PermissionCapability> = new Set([
  'users:manage',
  'users:employees:manage',
  'audit:read',
  'backup:export',
  'payroll:manage',
  'payroll:payments:manage',
  'payroll:advances:manage',
  'payroll:read_all',
  'employee:salary:read_all',
  'employee:salary:write',
]);

export class AuthService {
  constructor(
    private readonly identityRepo: IdentityRepository,
    private readonly companyRepo: CompanyStructureRepository,
    private readonly employeeRepo: EmployeeRepository,
    private readonly uow: UnitOfWork,
    private readonly hasher: PasswordHasherPort,
    private readonly tokens: TokenUtilsPort,
    private readonly totp: TotpServicePort,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly sessionTtlSeconds: number,
    private readonly assertModeAllowed: () => void,
  ) {
    this.assertModeAllowed();
  }

  async getBootstrapStatus(): Promise<{
    readonly ownerInitialized: boolean;
    readonly activeOwnersCount: number;
    readonly ownerEmailMasked: string | null;
    readonly ownerFullName: string | null;
    readonly bootstrapCompletedAt: string | null;
  }> {
    const [users, settings] = await Promise.all([
      this.identityRepo.listUsers(),
      this.companyRepo.getOrganisationSettings(),
    ]);
    const owners = users.filter((u) => u.role === 'OWNER' && u.status === 'ACTIVE');
    const primaryOwner = owners[0] ?? null;

    let masked: string | null = null;
    if (primaryOwner) {
      const [local, domain] = primaryOwner.email.split('@');
      masked =
        local && domain
          ? `${local.slice(0, 2)}***@${domain}`
          : '***';
    }

    return {
      ownerInitialized: owners.length > 0 || Boolean(settings?.bootstrapCompletedAt),
      activeOwnersCount: owners.length,
      ownerEmailMasked: masked,
      ownerFullName: primaryOwner?.fullName ?? null,
      bootstrapCompletedAt: settings?.bootstrapCompletedAt
        ? settings.bootstrapCompletedAt.toISOString()
        : null,
    };
  }

  async bootstrapInitialOwner(
    input: BootstrapOwnerRequest,
    meta: { ipAddress: string | null; requestId: string; appUrl?: string },
  ): Promise<{
    readonly created: boolean;
    readonly organisation: string;
    readonly ownerName: string;
    readonly ownerEmail: string;
    readonly role: 'OWNER';
    readonly status: 'ACTIVE';
    readonly loginUrl: string;
  }> {
    this.assertModeAllowed();
    const [existingUsers, existingSettings] = await Promise.all([
      this.identityRepo.listUsers(),
      this.companyRepo.getOrganisationSettings(),
    ]);

    const activeOwners = existingUsers.filter((u) => u.role === 'OWNER' && u.status === 'ACTIVE');
    if (activeOwners.length > 0 || existingSettings?.bootstrapCompletedAt) {
      throw new AppError(
        'CONFLICT',
        'Initial Owner account is already initialized and one-time bootstrap has been disabled.',
      );
    }

    const emailNormalized = input.email.trim().toLowerCase();
    const dupEmail = await this.identityRepo.findUserByEmail(emailNormalized);
    if (dupEmail) {
      throw new AppError('CONFLICT', `An account with email "${emailNormalized}" already exists.`);
    }

    const strength = evaluatePasswordStrength(
      input.password,
      existingSettings?.minPasswordLength ?? 10,
    );
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Owner password does not satisfy complexity requirements: ${strength.issues.join(', ')}.`,
      );
    }

    const now = this.clock.now();
    const ownerId = this.ids.nextId();
    const ownerUser: User = {
      id: ownerId,
      email: emailNormalized,
      passwordHash: this.hasher.hash(input.password),
      fullName: input.fullName.trim(),
      profileImageUrl: null,
      role: 'OWNER',
      employeeId: null,
      grantedPermissions: [],
      revokedPermissions: [],
      status: 'ACTIVE',
      mustChangePassword: false,
      passwordChangedAt: now,
      previousPasswordHashes: [],
      failedLoginCount: 0,
      lockedUntil: null,
      lastFailedLoginAt: null,
      mfaEnabled: false,
      sessionVersion: 1,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const bootstrapCtx: OrgContext = {
      actorUserId: ownerId,
      email: ownerUser.email,
      fullName: ownerUser.fullName,
      role: 'OWNER',
      permissions: resolveEffectivePermissions('OWNER'),
      employeeId: null,
      orgTimezone: existingSettings?.timezone ?? 'Asia/Kolkata',
      orgCurrency: existingSettings?.currency ?? 'INR',
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    };

    await this.uow.runInTransaction(async (tx) => {
      await this.identityRepo.saveUser(ownerUser, tx);
      if (existingSettings) {
        await this.companyRepo.saveOrganisationSettings(
          bootstrapCtx,
          { ...existingSettings, bootstrapCompletedAt: now, updatedAt: now },
          tx,
        );
      } else {
        await this.companyRepo.saveOrganisationSettings(
          bootstrapCtx,
          {
            id: this.ids.nextId(),
            businessName: 'Bhawani Auto Parts Pvt. Ltd.',
            legalName: 'Bhawani Auto Parts Private Limited',
            logoUrl: null,
            address: null,
            phone: null,
            officialEmail: ownerUser.email,
            contactPersonName: ownerUser.fullName,
            website: null,
            gstin: null,
            timezone: 'Asia/Kolkata',
            currency: 'INR',
            dateFormat: 'DD/MM/YYYY',
            timeFormat: '12H',
            fiscalYearStartMonth: 4,
            workingDays: [1, 2, 3, 4, 5, 6],
            weeklyOffDays: [0],
            standardWorkingHoursPerDay: 8.5,
            attendanceGeoFenceEnabled: false,
            attendanceIpCheckEnabled: false,
            allowedIpCidrs: [],
            payslipPrefix: 'BAP',
            maxFailedLoginAttempts: 5,
            lockoutDurationMinutes: 15,
            sessionMaxAgeMinutes: 480,
            sessionIdleTimeoutMinutes: 30,
            rememberMeDays: 0,
            minPasswordLength: 10,
            enforcePasswordReuseCount: 3,
            requireMfaForOwner: false,
            bootstrapCompletedAt: now,
            createdAt: now,
            updatedAt: now,
          },
          tx,
        );
      }

      await this.audit.record(
        bootstrapCtx,
        {
          module: 'AUTH',
          action: 'OWNER_BOOTSTRAP_COMPLETED',
          entityType: 'User',
          entityId: ownerId,
          afterJson: { email: ownerUser.email, role: 'OWNER', status: 'ACTIVE' },
        },
        tx,
      );
    });

    const baseAppUrl = (meta.appUrl ?? process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
    return {
      created: true,
      organisation: existingSettings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.',
      ownerName: ownerUser.fullName,
      ownerEmail: ownerUser.email,
      role: 'OWNER',
      status: 'ACTIVE',
      loginUrl: `${baseAppUrl}/login`,
    };
  }

  /**
   * Protected CLI-only recovery path for Organisation Owner credentials.
   * Never exposed through HTTP Admin endpoints so Admins cannot alter Owner accounts.
   */
  async recoverOwnerPasswordCli(
    ownerEmail: string,
    newPassword: string,
    requestId: string,
  ): Promise<{ email: string; updated: true }> {
    this.assertModeAllowed();
    const user = await this.identityRepo.findUserByEmail(ownerEmail);
    if (!user || user.role !== 'OWNER') {
      throw new AppError('NOT_FOUND', 'Owner account matching that email was not found.');
    }

    const settings = await this.companyRepo.getOrganisationSettings();
    const strength = evaluatePasswordStrength(newPassword, settings?.minPasswordLength ?? 10);
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `New password does not meet security policy: ${strength.issues.join(', ')}.`,
      );
    }

    const now = this.clock.now();
    const nextHistory = [user.passwordHash, ...user.previousPasswordHashes].slice(0, 10);
    await this.uow.runInTransaction(async (tx) => {
      await this.identityRepo.saveUser(
        {
          ...user,
          passwordHash: this.hasher.hash(newPassword),
          previousPasswordHashes: nextHistory,
          mustChangePassword: false,
          passwordChangedAt: now,
          failedLoginCount: 0,
          lockedUntil: null,
          lastFailedLoginAt: null,
          sessionVersion: user.sessionVersion + 1,
          updatedAt: now,
        },
        tx,
      );
      await this.identityRepo.revokeUserSessions(user.id, now, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          role: 'OWNER',
          requestId,
          ipAddress: '127.0.0.1',
        },
        {
          module: 'SECURITY',
          action: 'OWNER_CLI_RECOVERY_RESET',
          entityType: 'User',
          entityId: user.id,
          afterJson: { sessionsRevoked: true, lockCleared: true },
        },
        tx,
      );
    });

    return { email: user.email, updated: true };
  }

  async login(
    input: LoginRequest,
    meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
  ): Promise<AuthSessionResult> {
    const res = await this.authenticate(input, meta);
    if (res.mfaRequired) {
      throw new AppError(
        'UNAUTHORIZED',
        'MFA verification code is required to complete sign-in.',
      );
    }
    return res;
  }

  async authenticate(
    input: LoginRequest,
    meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
  ): Promise<LoginOutcomeResult> {
    this.assertModeAllowed();

    const normalizedEmail = input.email.trim().toLowerCase();
    const [user, settings] = await Promise.all([
      this.identityRepo.findUserByEmail(normalizedEmail),
      this.companyRepo.getOrganisationSettings(),
    ]);
    const now = this.clock.now();
    const maxAttempts = settings?.maxFailedLoginAttempts ?? 5;
    const lockoutMinutes = settings?.lockoutDurationMinutes ?? 15;

    if (!user) {
      await this.recordFailedLogin(null, normalizedEmail, 'INVALID_CREDENTIALS', 'Unknown account', meta, now);
      throw new AppError('UNAUTHORIZED', 'Invalid email or password.');
    }

    // Check active lockout window before accepting credentials
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.recordFailedLogin(
        user,
        normalizedEmail,
        'ACCOUNT_LOCKED',
        'Login attempted while account is locked',
        meta,
        now,
      );
      throw new AppError('UNAUTHORIZED', 'Invalid email or password.');
    }

    const passwordValid = this.hasher.verify(input.password, user.passwordHash);
    if (!passwordValid) {
      const nextFailedCount = user.failedLoginCount + 1;
      const shouldLock = nextFailedCount >= maxAttempts;
      const nextLockedUntil = shouldLock
        ? new Date(now.getTime() + lockoutMinutes * 60_000)
        : null;

      await this.uow.runInTransaction(async (tx) => {
        await this.identityRepo.saveUser(
          {
            ...user,
            failedLoginCount: nextFailedCount,
            lockedUntil: nextLockedUntil,
            lastFailedLoginAt: now,
            updatedAt: now,
          },
          tx,
        );
        await this.identityRepo.createLoginAttempt(
          {
            id: this.ids.nextId(),
            email: normalizedEmail,
            userId: user.id,
            outcome: shouldLock ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS',
            failureReason: shouldLock
              ? `Account locked for ${lockoutMinutes}m after ${nextFailedCount} failed attempts`
              : 'Incorrect password',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            occurredAt: now,
          },
          tx,
        );
        await this.audit.record(
          {
            actorUserId: user.id,
            role: user.role,
            requestId: meta.requestId,
            ipAddress: meta.ipAddress,
          },
          {
            module: 'AUTH',
            action: shouldLock ? 'USER_ACCOUNT_LOCKED' : 'USER_LOGIN_FAILED',
            entityType: 'User',
            entityId: user.id,
            afterJson: {
              failedLoginCount: nextFailedCount,
              lockedUntil: nextLockedUntil ? nextLockedUntil.toISOString() : null,
            },
          },
          tx,
        );
      });

      throw new AppError('UNAUTHORIZED', 'Invalid email or password.');
    }

    if (user.status !== 'ACTIVE') {
      await this.recordFailedLogin(
        user,
        normalizedEmail,
        'ACCOUNT_SUSPENDED',
        'Account deactivated or suspended',
        meta,
        now,
      );
      throw new AppError('FORBIDDEN', 'User account is suspended or deactivated.');
    }

    if (user.employeeId) {
      const tempCtx = this.buildSystemUserContext(user, settings, meta.requestId, meta.ipAddress);
      const emp = await this.employeeRepo.findById(tempCtx, user.employeeId);
      if (emp && (emp.status === 'SUSPENDED' || emp.status === 'TERMINATED' || emp.archivedAt !== null)) {
        await this.recordFailedLogin(
          user,
          normalizedEmail,
          'ACCOUNT_SUSPENDED',
          'Linked employee profile is inactive or terminated',
          meta,
          now,
        );
        throw new AppError('FORBIDDEN', 'User account is suspended or deactivated.');
      }
    }

    // Optional TOTP MFA Challenge when enabled on this user
    if (user.mfaEnabled) {
      const challengeExp = new Date(now.getTime() + 5 * 60_000);
      const challengeToken = this.totp.signChallengeToken({
        userId: user.id,
        ver: user.sessionVersion,
        exp: Math.floor(challengeExp.getTime() / 1000),
      });

      await this.uow.runInTransaction(async (tx) => {
        await this.identityRepo.createLoginAttempt(
          {
            id: this.ids.nextId(),
            email: normalizedEmail,
            userId: user.id,
            outcome: 'MFA_REQUIRED',
            failureReason: 'Awaiting TOTP / Recovery code verification',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            occurredAt: now,
          },
          tx,
        );
      });

      return {
        mfaRequired: true,
        mfaChallengeToken: challengeToken,
        expiresAt: challengeExp,
      };
    }

    return this.issueSessionAndAudit(user, settings, {
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      auditAction: 'USER_LOGIN_SUCCEEDED',
    });
  }

  async verifyMfaLogin(
    input: MfaVerifyLoginRequest,
    meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
  ): Promise<AuthSessionResult> {
    this.assertModeAllowed();
    const now = this.clock.now();
    const challenge = this.totp.verifyChallengeToken(
      input.mfaChallengeToken,
      Math.floor(now.getTime() / 1000),
    );
    if (!challenge) {
      throw new AppError('UNAUTHORIZED', 'MFA verification challenge expired or invalid.');
    }

    const [user, settings, mfaConfig, recoveryCodes] = await Promise.all([
      this.identityRepo.findUserById(challenge.userId),
      this.companyRepo.getOrganisationSettings(),
      this.identityRepo.findMfaByUserId(challenge.userId),
      this.identityRepo.listRecoveryCodes(challenge.userId),
    ]);

    if (!user || user.status !== 'ACTIVE' || user.sessionVersion !== challenge.ver) {
      throw new AppError('UNAUTHORIZED', 'Authentication session is no longer valid.');
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      throw new AppError('UNAUTHORIZED', 'Account is temporarily locked.');
    }
    if (!user.mfaEnabled || !mfaConfig || !mfaConfig.isEnabled) {
      throw new AppError('VALIDATION_ERROR', 'MFA is not enabled on this account.');
    }

    const secret = this.totp.decryptSecret(mfaConfig.encryptedSecret);
    const totpCheck = this.totp.verifyCode(
      secret,
      input.code,
      now.getTime(),
      mfaConfig.lastVerifiedStep,
    );

    let usedRecoveryCode: MfaRecoveryCode | null = null;
    if (!totpCheck.valid) {
      const candidateHash = this.totp.hashRecoveryCode(input.code);
      usedRecoveryCode =
        recoveryCodes.find((c) => c.codeHash === candidateHash && c.usedAt === null) ?? null;
    }

    if (!totpCheck.valid && !usedRecoveryCode) {
      const maxAttempts = settings?.maxFailedLoginAttempts ?? 5;
      const lockoutMinutes = settings?.lockoutDurationMinutes ?? 15;
      const nextFailed = user.failedLoginCount + 1;
      const shouldLock = nextFailed >= maxAttempts;
      const nextLockedUntil = shouldLock ? new Date(now.getTime() + lockoutMinutes * 60_000) : null;

      await this.uow.runInTransaction(async (tx) => {
        await this.identityRepo.saveUser(
          {
            ...user,
            failedLoginCount: nextFailed,
            lockedUntil: nextLockedUntil,
            lastFailedLoginAt: now,
            updatedAt: now,
          },
          tx,
        );
        await this.identityRepo.createLoginAttempt(
          {
            id: this.ids.nextId(),
            email: user.email,
            userId: user.id,
            outcome: 'MFA_FAILED',
            failureReason: 'Invalid MFA or recovery code',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            occurredAt: now,
          },
          tx,
        );
        await this.audit.record(
          {
            actorUserId: user.id,
            role: user.role,
            requestId: meta.requestId,
            ipAddress: meta.ipAddress,
          },
          {
            module: 'AUTH',
            action: shouldLock ? 'USER_ACCOUNT_LOCKED' : 'MFA_VERIFICATION_FAILED',
            entityType: 'User',
            entityId: user.id,
          },
          tx,
        );
      });

      throw new AppError('UNAUTHORIZED', 'Invalid authenticator or recovery code.');
    }

    return this.issueSessionAndAudit(
      user,
      settings,
      {
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
        auditAction: usedRecoveryCode ? 'MFA_RECOVERY_CODE_USED' : 'MFA_LOGIN_VERIFIED',
      },
      async (tx) => {
        if (totpCheck.matchedStep !== null) {
          await this.identityRepo.saveMfaConfiguration(
            { ...mfaConfig, lastVerifiedStep: totpCheck.matchedStep, updatedAt: now },
            tx,
          );
        }
        if (usedRecoveryCode) {
          await this.identityRepo.markRecoveryCodeUsed(usedRecoveryCode.id, now, tx);
        }
      },
    );
  }

  async resolveSessionContext(
    rawToken: string | undefined,
    requestId: string,
    ipAddress: string | null = null,
    options?: {
      readonly tabToken?: string | null;
      readonly requireTabToken?: boolean;
    },
  ): Promise<{ context: OrgContext; actor: ActorSessionDto; sessionId: string } | null> {
    this.assertModeAllowed();
    if (!rawToken) return null;

    const claims = await this.tokens.verifySessionToken(rawToken);
    if (!claims) return null;

    if (options?.requireTabToken || (options?.tabToken !== undefined && options.tabToken !== null)) {
      if (!this.verifyBoundTabToken(claims.tid, options?.tabToken)) {
        return null;
      }
    }

    const [sessionWithUser, settings] = await Promise.all([
      this.identityRepo.findSessionWithUserById(claims.sid),
      this.companyRepo.getOrganisationSettings(),
    ]);
    if (!sessionWithUser) return null;

    const { session, user } = sessionWithUser;
    const now = this.clock.now();
    if (session.revokedAt !== null || session.expiresAt <= now) {
      return null;
    }

    if (user.status !== 'ACTIVE' || user.sessionVersion !== claims.ver) {
      return null;
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      return null;
    }

    const idleTimeoutMinutes = Math.min(Math.max(settings?.sessionIdleTimeoutMinutes ?? 30, 1), 480);
    const idleElapsedMs = now.getTime() - session.lastSeenAt.getTime();
    if (idleElapsedMs > idleTimeoutMinutes * 60_000) {
      try {
        await this.identityRepo.revokeSessionById(session.id, now);
      } catch {
        // Non-fatal idle cleanup
      }
      return null;
    }

    const orgTimezone = settings?.timezone ?? 'Asia/Kolkata';
    const orgCurrency = settings?.currency ?? 'INR';
    const permissions = resolveEffectivePermissions(
      user.role,
      user.grantedPermissions,
      user.revokedPermissions,
    );

    const context: OrgContext = {
      actorUserId: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      permissions,
      employeeId: user.employeeId,
      orgTimezone,
      orgCurrency,
      requestId,
      ipAddress,
    };

    const actor: ActorSessionDto = {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      profileImageUrl: user.profileImageUrl,
      role: user.role,
      permissions: [...permissions],
      employeeId: user.employeeId,
      organisationName: settings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.',
      timezone: orgTimezone,
      currency: orgCurrency,
      mustChangePassword: user.mustChangePassword,
      mfaEnabled: user.mfaEnabled,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    };

    const ttlSeconds = this.resolveSessionTtlSeconds(settings);
    const maxAbsoluteExpiresAt = new Date(session.createdAt.getTime() + ttlSeconds * 1000);
    const isWithinCloseGrace =
      session.expiresAt.getTime() - now.getTime() <= 30_000 && maxAbsoluteExpiresAt > now;
    const activityIntervalMs = Math.min(60_000, Math.floor((idleTimeoutMinutes * 60_000) / 3));

    if (isWithinCloseGrace || idleElapsedMs > activityIntervalMs) {
      try {
        await this.identityRepo.touchSessionActivity(
          session.id,
          now,
          ipAddress ?? session.ipAddress,
          isWithinCloseGrace ? maxAbsoluteExpiresAt : undefined,
        );
      } catch {
        // Non-fatal activity timestamp refresh
      }
    }

    return { context, actor, sessionId: session.id };
  }

  /**
   * Minimal gate check used exclusively by top-level browser document requests (before tab header is available)
   * to distinguish an active cookie awaiting sessionStorage tab verification from an unauthenticated visitor.
   * Never returns user PII, employee data, or permissions.
   */
  async hasActiveCookieSessionForGate(rawToken: string | undefined): Promise<boolean> {
    this.assertModeAllowed();
    if (!rawToken) return false;
    const claims = await this.tokens.verifySessionToken(rawToken);
    if (!claims) return false;

    const [sessionWithUser, settings] = await Promise.all([
      this.identityRepo.findSessionWithUserById(claims.sid),
      this.companyRepo.getOrganisationSettings(),
    ]);
    if (!sessionWithUser) return false;

    const { session, user } = sessionWithUser;
    const now = this.clock.now();
    if (session.revokedAt !== null || session.expiresAt <= now) return false;
    if (user.status !== 'ACTIVE' || user.sessionVersion !== claims.ver) return false;
    if (user.lockedUntil && user.lockedUntil > now) return false;

    const idleTimeoutMinutes = Math.min(Math.max(settings?.sessionIdleTimeoutMinutes ?? 30, 1), 480);
    if (now.getTime() - session.lastSeenAt.getTime() > idleTimeoutMinutes * 60_000) {
      return false;
    }
    return true;
  }

  async markTabClosing(rawToken: string | undefined, tabToken: string | undefined): Promise<boolean> {
    this.assertModeAllowed();
    if (!rawToken || !tabToken) return false;
    const claims = await this.tokens.verifySessionToken(rawToken);
    if (!claims || !this.verifyBoundTabToken(claims.tid, tabToken)) {
      return false;
    }
    const existing = await this.identityRepo.findSessionById(claims.sid);
    if (!existing || existing.revokedAt !== null) return false;

    // 8s grace window cleanly preserves normal F5 page refresh while expiring closed tabs quickly
    const graceExpiresAt = new Date(this.clock.now().getTime() + 8_000);
    await this.identityRepo.setSessionClosingGrace(claims.sid, graceExpiresAt);
    return true;
  }

  // ===========================================================================
  // SELF-SERVICE ACCOUNT PROFILE, PASSWORD, SESSIONS & OPTIONAL MFA (ALL ROLES)
  // ===========================================================================

  async getMyAccountProfile(ctx: OrgContext): Promise<UserAccountProfileDto> {
    const user = await this.identityRepo.findUserById(ctx.actorUserId);
    if (!user) {
      throw new AppError('NOT_FOUND', 'User account not found.');
    }

    let empCode: string | null = null;
    let deptName: string | null = null;
    let desigTitle: string | null = null;
    let joiningDate: string | null = null;
    let phone: string | null = null;

    if (user.employeeId) {
      const [emp, depts, desigs] = await Promise.all([
        this.employeeRepo.findById(ctx, user.employeeId),
        this.companyRepo.listDepartments(ctx),
        this.companyRepo.listDesignations(ctx),
      ]);
      if (emp) {
        empCode = emp.employeeCode;
        deptName = depts.find((d) => d.id === emp.departmentId)?.name ?? null;
        desigTitle = desigs.find((d) => d.id === emp.designationId)?.title ?? null;
        joiningDate = emp.joiningDate;
        phone = emp.phone;
      }
    }

    return {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      profileImageUrl: user.profileImageUrl,
      role: user.role,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      passwordChangedAt: user.passwordChangedAt ? user.passwordChangedAt.toISOString() : null,
      mfaEnabled: user.mfaEnabled,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      createdAt: user.createdAt.toISOString(),
      employeeCode: empCode,
      departmentName: deptName,
      designationTitle: desigTitle,
      joiningDate,
      phone,
      permissions: [...ctx.permissions],
    };
  }

  async updateOwnProfile(
    ctx: OrgContext,
    input: UpdateOwnProfileRequest,
  ): Promise<UserAccountProfileDto> {
    const user = await this.identityRepo.findUserById(ctx.actorUserId);
    if (!user) throw new AppError('NOT_FOUND', 'User account not found.');

    let nextImageUrl =
      input.profileImageUrl !== undefined ? input.profileImageUrl : user.profileImageUrl;
    if (nextImageUrl && nextImageUrl.startsWith('data:')) {
      const validated = validateSafeUpload({
        kind: 'LOGO_IMAGE',
        fileName: input.profileImageFileName ?? 'avatar.png',
        dataUrl: nextImageUrl,
      });
      nextImageUrl = validated.dataUrl;
    }

    const now = this.clock.now();
    const updatedUser: User = {
      ...user,
      fullName: input.fullName ?? user.fullName,
      profileImageUrl: nextImageUrl,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveUser(updatedUser, tx);

      if (input.phone !== undefined && user.employeeId) {
        const emp = await this.employeeRepo.findById(ctx, user.employeeId);
        if (emp && !emp.archivedAt && emp.status !== 'TERMINATED') {
          await this.employeeRepo.save(
            ctx,
            {
              ...emp,
              phone: input.phone,
              version: emp.version + 1,
              updatedAt: now,
            },
            emp.version,
            tx,
          );
        }
      }

      await this.audit.record(
        ctx,
        {
          module: 'AUTH',
          action: 'OWN_PROFILE_UPDATED',
          entityType: 'User',
          entityId: user.id,
          beforeJson: { fullName: user.fullName, hasAvatar: Boolean(user.profileImageUrl) },
          afterJson: { fullName: updatedUser.fullName, hasAvatar: Boolean(updatedUser.profileImageUrl) },
        },
        tx,
      );
    });

    return this.getMyAccountProfile(ctx);
  }

  async changeOwnPassword(
    ctx: OrgContext,
    currentSessionId: string | undefined,
    input: ChangeOwnPasswordRequest,
    meta: { ipAddress: string | null; userAgent: string | null },
  ): Promise<{
    readonly changed: true;
    readonly signedToken: string;
    readonly tabToken: string;
    readonly expiresAt: Date;
    readonly actor: ActorSessionDto;
  }> {
    const user = await this.identityRepo.findUserById(ctx.actorUserId);
    if (!user) throw new AppError('NOT_FOUND', 'User account not found.');

    if (!this.hasher.verify(input.currentPassword, user.passwordHash)) {
      throw new AppError('UNAUTHORIZED', 'Current password is incorrect.');
    }

    const settings = await this.companyRepo.getOrganisationSettings();
    const minLen = settings?.minPasswordLength ?? 10;
    const reuseCount = settings?.enforcePasswordReuseCount ?? 3;
    const strength = evaluatePasswordStrength(input.newPassword, minLen);
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `New password is too weak: ${strength.issues.join(', ')}.`,
      );
    }

    if (this.hasher.verify(input.newPassword, user.passwordHash)) {
      throw new AppError('VALIDATION_ERROR', 'New password cannot match your current password.');
    }
    for (const oldHash of user.previousPasswordHashes.slice(0, reuseCount)) {
      if (this.hasher.verify(input.newPassword, oldHash)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Cannot reuse any of your last ${reuseCount} passwords.`,
        );
      }
    }

    const now = this.clock.now();
    const currentSession = currentSessionId
      ? await this.identityRepo.findSessionById(currentSessionId)
      : null;
    const ttlSec = this.resolveSessionTtlSeconds(settings);
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);
    const rotatedSessionId = this.ids.nextId();
    const nextVersion = user.sessionVersion + 1;
    const parsedUa = parseUserAgentSummary(meta.userAgent ?? currentSession?.userAgent);
    const wasFirstLogin = user.mustChangePassword;
    const tabToken = this.tokens.generateOpaqueToken().raw;
    const tid = this.tokens.sha256Hex(tabToken);

    const updatedUser: User = {
      ...user,
      passwordHash: this.hasher.hash(input.newPassword),
      previousPasswordHashes: [user.passwordHash, ...user.previousPasswordHashes].slice(0, 10),
      mustChangePassword: false,
      passwordChangedAt: now,
      sessionVersion: nextVersion,
      updatedAt: now,
    };

    const rotatedSession: UserSession = {
      id: rotatedSessionId,
      userId: user.id,
      tokenFamily: currentSession?.tokenFamily ?? this.ids.nextId(),
      ipAddress: meta.ipAddress ?? currentSession?.ipAddress ?? null,
      userAgent: meta.userAgent ?? currentSession?.userAgent ?? null,
      deviceLabel: parsedUa.deviceLabel,
      browserName: parsedUa.browserName,
      rememberMe: false,
      expiresAt,
      revokedAt: null,
      lastSeenAt: now,
      createdAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveUser(updatedUser, tx);
      await this.identityRepo.revokeUserSessions(user.id, now, tx);
      await this.identityRepo.createSession(rotatedSession, tx);
      await this.audit.record(
        ctx,
        {
          module: 'AUTH',
          action: wasFirstLogin ? 'FIRST_LOGIN_PASSWORD_CHANGED' : 'OWN_PASSWORD_CHANGED',
          entityType: 'User',
          entityId: user.id,
          afterJson: { otherSessionsRevoked: true, sessionRotated: true },
        },
        tx,
      );
    });

    const signedToken = await this.tokens.signSessionToken({
      sid: rotatedSessionId,
      sub: updatedUser.id,
      role: updatedUser.role,
      ver: nextVersion,
      tid,
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(expiresAt.getTime() / 1000),
    });

    const actor = await this.buildActorDto(updatedUser);
    return { changed: true, signedToken, tabToken, expiresAt, actor };
  }

  async listMySessions(
    ctx: OrgContext,
    currentSessionId: string,
  ): Promise<readonly UserSessionDto[]> {
    const sessions = await this.identityRepo.listSessionsForUser(ctx.actorUserId, false);
    const now = this.clock.now();
    return sessions
      .filter((s) => s.expiresAt > now)
      .map((s) => this.toSessionDto(s, currentSessionId));
  }

  async revokeMySession(
    ctx: OrgContext,
    currentSessionId: string,
    targetSessionId: string,
  ): Promise<{ revoked: true; revokedCurrent: boolean }> {
    const session = await this.identityRepo.findSessionById(targetSessionId);
    if (!session || session.userId !== ctx.actorUserId) {
      throw new AppError('NOT_FOUND', 'Session not found for your account.');
    }

    const now = this.clock.now();
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.revokeSessionById(targetSessionId, now, tx);
      await this.audit.record(
        ctx,
        {
          module: 'AUTH',
          action: 'SESSION_REVOKED_SELF',
          entityType: 'UserSession',
          entityId: targetSessionId,
          afterJson: { isCurrent: targetSessionId === currentSessionId },
        },
        tx,
      );
    });

    return { revoked: true, revokedCurrent: targetSessionId === currentSessionId };
  }

  async revokeAllMyOtherSessions(
    ctx: OrgContext,
    currentSessionId: string,
  ): Promise<{ revokedCount: number }> {
    const now = this.clock.now();
    let revokedCount = 0;
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      revokedCount = await this.identityRepo.revokeOtherUserSessions(
        ctx.actorUserId,
        currentSessionId,
        now,
        tx,
      );
      await this.audit.record(
        ctx,
        {
          module: 'AUTH',
          action: 'OTHER_SESSIONS_REVOKED_SELF',
          entityType: 'User',
          entityId: ctx.actorUserId,
          afterJson: { revokedCount },
        },
        tx,
      );
    });
    return { revokedCount };
  }

  // ===========================================================================
  // OPTIONAL TOTP MFA SETTINGS
  // ===========================================================================

  async getMfaStatus(ctx: OrgContext): Promise<MfaStatusDto> {
    const [user, config, codes, settings] = await Promise.all([
      this.identityRepo.findUserById(ctx.actorUserId),
      this.identityRepo.findMfaByUserId(ctx.actorUserId),
      this.identityRepo.listRecoveryCodes(ctx.actorUserId),
      this.companyRepo.getOrganisationSettings(),
    ]);
    if (!user) throw new AppError('NOT_FOUND', 'User not found.');
    const unusedCount = codes.filter((c) => c.usedAt === null).length;

    return {
      isEnabled: user.mfaEnabled && Boolean(config?.isEnabled),
      enabledAt: config?.enabledAt ? config.enabledAt.toISOString() : null,
      remainingRecoveryCodesCount: unusedCount,
      recommendedForRole: user.role === 'OWNER' || Boolean(settings?.requireMfaForOwner),
    };
  }

  async beginMfaSetup(ctx: OrgContext): Promise<{
    readonly manualSecret: string;
    readonly otpAuthUri: string;
    readonly qrSvg: string;
  }> {
    const user = await this.identityRepo.findUserById(ctx.actorUserId);
    if (!user) throw new AppError('NOT_FOUND', 'User not found.');

    const existing = await this.identityRepo.findMfaByUserId(user.id);
    const rawSecret = this.totp.generateSecret();
    const encryptedPending = this.totp.encryptSecret(rawSecret);
    const now = this.clock.now();

    const nextConfig: MfaConfiguration = {
      id: existing?.id ?? this.ids.nextId(),
      userId: user.id,
      encryptedSecret: existing?.isEnabled ? existing.encryptedSecret : encryptedPending,
      pendingSecretEncrypted: encryptedPending,
      isEnabled: existing?.isEnabled ?? false,
      enabledAt: existing?.enabledAt ?? null,
      lastVerifiedStep: existing?.lastVerifiedStep ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveMfaConfiguration(nextConfig, tx);
      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: 'MFA_SETUP_INITIATED',
          entityType: 'User',
          entityId: user.id,
        },
        tx,
      );
    });

    const otpAuthUri = this.totp.buildOtpAuthUri(user.email, rawSecret, 'Bhawani Auto Parts');
    const qrSvg = await this.totp.renderQrSvg(otpAuthUri);
    return { manualSecret: rawSecret, otpAuthUri, qrSvg };
  }

  async confirmMfaSetup(
    ctx: OrgContext,
    input: MfaConfirmSetupRequest,
  ): Promise<{ readonly enabled: true; readonly recoveryCodes: readonly string[] }> {
    const [user, config] = await Promise.all([
      this.identityRepo.findUserById(ctx.actorUserId),
      this.identityRepo.findMfaByUserId(ctx.actorUserId),
    ]);
    if (!user || !config || !config.pendingSecretEncrypted) {
      throw new AppError('VALIDATION_ERROR', 'No pending authenticator setup found. Start MFA setup first.');
    }

    const rawSecret = this.totp.decryptSecret(config.pendingSecretEncrypted);
    const now = this.clock.now();
    const check = this.totp.verifyCode(rawSecret, input.code, now.getTime(), null);
    if (!check.valid) {
      throw new AppError('VALIDATION_ERROR', 'Authenticator code is incorrect or expired.');
    }

    const generatedCodes = this.totp.generateRecoveryCodes(10);
    const codeEntities: MfaRecoveryCode[] = generatedCodes.map((c) => ({
      id: this.ids.nextId(),
      userId: user.id,
      codeHash: c.hash,
      usedAt: null,
      createdAt: now,
    }));

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveMfaConfiguration(
        {
          ...config,
          encryptedSecret: config.pendingSecretEncrypted!,
          pendingSecretEncrypted: null,
          isEnabled: true,
          enabledAt: now,
          lastVerifiedStep: check.matchedStep,
          updatedAt: now,
        },
        tx,
      );
      await this.identityRepo.saveUser(
        { ...user, mfaEnabled: true, updatedAt: now },
        tx,
      );
      await this.identityRepo.replaceRecoveryCodes(user.id, codeEntities, tx);
      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: 'MFA_ENABLED',
          entityType: 'User',
          entityId: user.id,
          afterJson: { recoveryCodesIssued: codeEntities.length },
        },
        tx,
      );
    });

    return {
      enabled: true,
      recoveryCodes: generatedCodes.map((c) => c.raw),
    };
  }

  async regenerateMfaRecoveryCodes(
    ctx: OrgContext,
    input: MfaRegenerateRecoveryRequest,
  ): Promise<{ readonly recoveryCodes: readonly string[] }> {
    const user = await this.identityRepo.findUserById(ctx.actorUserId);
    if (!user || !user.mfaEnabled) {
      throw new AppError('VALIDATION_ERROR', 'MFA must be enabled before regenerating recovery codes.');
    }
    if (!this.hasher.verify(input.currentPassword, user.passwordHash)) {
      throw new AppError('UNAUTHORIZED', 'Current password is incorrect.');
    }

    const now = this.clock.now();
    const generated = this.totp.generateRecoveryCodes(10);
    const entities: MfaRecoveryCode[] = generated.map((c) => ({
      id: this.ids.nextId(),
      userId: user.id,
      codeHash: c.hash,
      usedAt: null,
      createdAt: now,
    }));

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.replaceRecoveryCodes(user.id, entities, tx);
      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: 'MFA_RECOVERY_CODES_REGENERATED',
          entityType: 'User',
          entityId: user.id,
        },
        tx,
      );
    });

    return { recoveryCodes: generated.map((c) => c.raw) };
  }

  async disableMfa(
    ctx: OrgContext,
    input: MfaDisableRequest,
  ): Promise<{ readonly disabled: true }> {
    const [user, config] = await Promise.all([
      this.identityRepo.findUserById(ctx.actorUserId),
      this.identityRepo.findMfaByUserId(ctx.actorUserId),
    ]);
    if (!user) throw new AppError('NOT_FOUND', 'User not found.');
    if (!this.hasher.verify(input.currentPassword, user.passwordHash)) {
      throw new AppError('UNAUTHORIZED', 'Current password reauthentication failed.');
    }

    const now = this.clock.now();
    if (config?.isEnabled && input.code) {
      const secret = this.totp.decryptSecret(config.encryptedSecret);
      const check = this.totp.verifyCode(secret, input.code, now.getTime(), config.lastVerifiedStep);
      if (!check.valid) {
        throw new AppError('VALIDATION_ERROR', 'Provided MFA code is invalid.');
      }
    }

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (config) {
        await this.identityRepo.saveMfaConfiguration(
          {
            ...config,
            isEnabled: false,
            pendingSecretEncrypted: null,
            updatedAt: now,
          },
          tx,
        );
      }
      await this.identityRepo.replaceRecoveryCodes(user.id, [], tx);
      await this.identityRepo.saveUser(
        { ...user, mfaEnabled: false, updatedAt: now },
        tx,
      );
      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: 'MFA_DISABLED',
          entityType: 'User',
          entityId: user.id,
        },
        tx,
      );
    });

    return { disabled: true };
  }

  // ===========================================================================
  // OWNER & ADMIN USER ACCOUNT GOVERNANCE (BACKEND RBAC + PRIVILEGE GUARDRAILS)
  // ===========================================================================

  async listUsers(
    ctx: OrgContext,
    filter?: { readonly role?: OrgRole; readonly status?: 'ACTIVE' | 'SUSPENDED'; readonly search?: string; readonly lockedOnly?: boolean },
    preloaded?: {
      readonly users?: readonly User[];
      readonly employees?: ReadonlyArray<{
        readonly id: string;
        readonly firstName: string;
        readonly lastName: string;
        readonly employeeCode: string;
        readonly phone: string | null;
      }>;
    },
  ): Promise<readonly UserRoleSummaryDto[]> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may inspect user accounts.',
    );

    const isOwnerActor = hasPermission(ctx, 'users:manage');
    const now = this.clock.now();
    const [users, employeesList] = await Promise.all([
      preloaded?.users ? Promise.resolve(preloaded.users) : this.identityRepo.listUsers(),
      preloaded?.employees
        ? Promise.resolve(preloaded.employees)
        : this.employeeRepo
            .list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 })
            .then((res) => res.items),
    ]);
    const empMap = new Map(employeesList.map((e) => [e.id, e]));
    const searchQ = filter?.search?.trim().toLowerCase();

    return users
      .filter((u) => (isOwnerActor ? true : u.role !== 'OWNER'))
      .filter((u) => (filter?.role ? u.role === filter.role : true))
      .filter((u) => (filter?.status ? u.status === filter.status : true))
      .filter((u) => (filter?.lockedOnly ? Boolean(u.lockedUntil && u.lockedUntil > now) : true))
      .filter((u) => {
        if (!searchQ) return true;
        const emp = u.employeeId ? empMap.get(u.employeeId) : undefined;
        return (
          u.fullName.toLowerCase().includes(searchQ) ||
          u.email.toLowerCase().includes(searchQ) ||
          (emp?.employeeCode ?? '').toLowerCase().includes(searchQ) ||
          (emp?.phone ?? '').toLowerCase().includes(searchQ)
        );
      })
      .map((u) => {
        const emp = u.employeeId ? empMap.get(u.employeeId) : undefined;
        return this.toUserSummaryDto(
          u,
          emp ? `${emp.firstName} ${emp.lastName}` : null,
          emp?.employeeCode ?? null,
          emp?.phone ?? null,
          now,
        );
      });
  }

  async getUserDetail(ctx: OrgContext, userId: string): Promise<UserAccountDetailDto> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may inspect user account details.',
    );

    const target = await this.identityRepo.findUserById(userId);
    if (!target) throw new AppError('NOT_FOUND', 'User account not found.');
    this.assertCanManageTargetUser(ctx, target);

    const [sessions, attemptsPage, emp] = await Promise.all([
      this.identityRepo.listSessionsForUser(userId, false),
      this.identityRepo.listLoginAttempts({ userId }, { page: 1, pageSize: 20 }),
      target.employeeId ? this.employeeRepo.findById(ctx, target.employeeId) : Promise.resolve(null),
    ]);

    const now = this.clock.now();
    const summary = this.toUserSummaryDto(
      target,
      emp ? `${emp.firstName} ${emp.lastName}` : null,
      emp?.employeeCode ?? null,
      emp?.phone ?? null,
      now,
    );

    return {
      ...summary,
      activeSessions: sessions
        .filter((s) => s.revokedAt === null && s.expiresAt > now)
        .map((s) => this.toSessionDto(s, '')),
      recentLoginAttempts: attemptsPage.items.map(this.toLoginAttemptDto),
    };
  }

  async createUser(ctx: OrgContext, input: CreateStaffUserRequest): Promise<CreateUserResult> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may create user accounts.',
    );

    const isOwnerActor = hasPermission(ctx, 'users:manage');
    if (input.role === 'OWNER' && !isOwnerActor) {
      throw new AppError('FORBIDDEN', 'Only an existing Organisation Owner may create another Owner account.');
    }

    if (!isOwnerActor) {
      this.assertAdminCapabilityBounds(input.grantedPermissions, input.revokedPermissions);
    }

    const existingEmail = await this.identityRepo.findUserByEmail(input.email);
    if (existingEmail) {
      throw new AppError('CONFLICT', `User email "${input.email}" already exists.`);
    }

    let linkedEmpName: string | null = null;
    let linkedEmpCode: string | null = null;
    let linkedEmpPhone: string | null = null;
    if (input.employeeId) {
      const emp = await this.employeeRepo.findById(ctx, input.employeeId);
      if (!emp) throw new AppError('NOT_FOUND', 'Linked employee record not found.');
      const alreadyLinked = await this.identityRepo.findUserByEmployeeId(input.employeeId);
      if (alreadyLinked) {
        throw new AppError('CONFLICT', 'Employee profile is already linked to another user login.');
      }
      linkedEmpName = `${emp.firstName} ${emp.lastName}`;
      linkedEmpCode = emp.employeeCode;
      linkedEmpPhone = emp.phone;
    }

    const settings = await this.companyRepo.getOrganisationSettings();
    const generatedTemp = input.generateTemporaryPassword
      ? this.tokens.generateTemporaryPassword()
      : undefined;
    const rawPassword = generatedTemp ?? input.password;
    if (!rawPassword) {
      throw new AppError('VALIDATION_ERROR', 'Password or temporary password generation is required.');
    }
    const strength = evaluatePasswordStrength(rawPassword, settings?.minPasswordLength ?? 10);
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Password does not meet complexity rules: ${strength.issues.join(', ')}.`,
      );
    }

    const now = this.clock.now();
    const user: User = {
      id: this.ids.nextId(),
      email: input.email.trim().toLowerCase(),
      passwordHash: this.hasher.hash(rawPassword),
      fullName: input.fullName.trim(),
      profileImageUrl: null,
      role: input.role,
      employeeId: input.employeeId ?? null,
      grantedPermissions: [...new Set(input.grantedPermissions)] as PermissionCapability[],
      revokedPermissions: [...new Set(input.revokedPermissions)] as PermissionCapability[],
      status: input.status ?? 'ACTIVE',
      mustChangePassword: input.requirePasswordChange ?? Boolean(generatedTemp),
      passwordChangedAt: now,
      previousPasswordHashes: [],
      failedLoginCount: 0,
      lockedUntil: null,
      lastFailedLoginAt: null,
      mfaEnabled: false,
      sessionVersion: 1,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveUser(user, tx);
      await this.audit.record(
        ctx,
        {
          module: 'USERS',
          action: generatedTemp ? 'USER_CREATED_WITH_TEMP_PASSWORD' : 'USER_CREATED',
          entityType: 'User',
          entityId: user.id,
          afterJson: {
            email: user.email,
            fullName: user.fullName,
            role: user.role,
            status: user.status,
            employeeId: user.employeeId,
            mustChangePassword: user.mustChangePassword,
            tempPasswordGenerated: Boolean(generatedTemp),
            grantedPermissions: user.grantedPermissions,
          },
        },
        tx,
      );
    });

    return {
      user: this.toUserSummaryDto(user, linkedEmpName, linkedEmpCode, linkedEmpPhone, now),
      temporaryPasswordOnce: generatedTemp,
    };
  }

  async updateUserRoleAndPermissions(
    ctx: OrgContext,
    userId: string,
    input: UpdateUserRolePermissionsRequest,
  ): Promise<UserRoleSummaryDto> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may modify user accounts.',
    );

    const existing = await this.identityRepo.findUserById(userId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'User account not found.');
    }

    this.assertCanManageTargetUser(ctx, existing, input.role);
    const isOwnerActor = hasPermission(ctx, 'users:manage');

    if (!isOwnerActor) {
      this.assertAdminCapabilityBounds(input.grantedPermissions ?? [], input.revokedPermissions ?? []);
    }

    if (ctx.actorUserId === userId) {
      if (input.status === 'SUSPENDED') {
        throw new AppError('BUSINESS_RULE_VIOLATION', 'You cannot deactivate your own active account.');
      }
      if (input.role && input.role !== existing.role) {
        if (existing.role === 'OWNER') {
          throw new AppError('BUSINESS_RULE_VIOLATION', 'Owner cannot demote their own primary role.');
        }
        throw new AppError('FORBIDDEN', 'You cannot alter your own assigned role.');
      }
    }

    // Protect last active OWNER invariant
    const willLeaveOwnerRole =
      existing.role === 'OWNER' &&
      ((input.role !== undefined && input.role !== 'OWNER') || input.status === 'SUSPENDED');
    if (willLeaveOwnerRole) {
      const activeOwners = await this.identityRepo.countActiveOwners();
      if (activeOwners <= 1) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'At least one ACTIVE Organisation Owner account must always exist.',
        );
      }
    }

    let linkedEmpName: string | null = null;
    let linkedEmpCode: string | null = null;
    let linkedEmpPhone: string | null = null;
    const nextEmployeeId = input.employeeId !== undefined ? input.employeeId : existing.employeeId;
    if (nextEmployeeId) {
      const emp = await this.employeeRepo.findById(ctx, nextEmployeeId);
      if (!emp) throw new AppError('NOT_FOUND', 'Employee profile not found.');
      const collision = await this.identityRepo.findUserByEmployeeId(nextEmployeeId);
      if (collision && collision.id !== userId) {
        throw new AppError('CONFLICT', 'Selected employee profile is already linked to another user.');
      }
      linkedEmpName = `${emp.firstName} ${emp.lastName}`;
      linkedEmpCode = emp.employeeCode;
      linkedEmpPhone = emp.phone;
    }

    const nextEmail = input.email ? input.email.trim().toLowerCase() : existing.email;
    if (nextEmail !== existing.email) {
      const emailDup = await this.identityRepo.findUserByEmail(nextEmail);
      if (emailDup && emailDup.id !== userId) {
        throw new AppError('CONFLICT', `User email "${nextEmail}" is already registered.`);
      }
    }

    const nextRole = input.role ?? existing.role;
    const nextStatus = input.status ?? existing.status;
    const nextGranted = input.grantedPermissions
      ? ([...new Set(input.grantedPermissions)] as PermissionCapability[])
      : existing.grantedPermissions;
    const nextRevoked = input.revokedPermissions
      ? ([...new Set(input.revokedPermissions)] as PermissionCapability[])
      : existing.revokedPermissions;

    const now = this.clock.now();
    const updated: User = {
      ...existing,
      fullName: input.fullName ? input.fullName.trim() : existing.fullName,
      email: nextEmail,
      role: nextRole,
      status: nextStatus,
      employeeId: nextEmployeeId,
      grantedPermissions: nextGranted,
      revokedPermissions: nextRevoked,
      mustChangePassword:
        input.mustChangePassword !== undefined ? input.mustChangePassword : existing.mustChangePassword,
      sessionVersion: existing.sessionVersion + 1,
      updatedAt: now,
    };

    const action =
      existing.status !== updated.status
        ? updated.status === 'ACTIVE'
          ? 'USER_ACCOUNT_ACTIVATED'
          : 'USER_ACCOUNT_DEACTIVATED'
        : existing.role !== updated.role
          ? 'USER_ROLE_CHANGED'
          : 'USER_ROLE_PERMISSIONS_UPDATED';

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveUser(updated, tx);
      await this.identityRepo.revokeUserSessions(userId, now, tx);
      await this.audit.record(
        ctx,
        {
          module: 'USERS',
          action,
          entityType: 'User',
          entityId: userId,
          beforeJson: {
            fullName: existing.fullName,
            email: existing.email,
            role: existing.role,
            status: existing.status,
            employeeId: existing.employeeId,
            mustChangePassword: existing.mustChangePassword,
            grantedPermissions: existing.grantedPermissions,
            revokedPermissions: existing.revokedPermissions,
          },
          afterJson: {
            fullName: updated.fullName,
            email: updated.email,
            role: updated.role,
            status: updated.status,
            employeeId: updated.employeeId,
            mustChangePassword: updated.mustChangePassword,
            grantedPermissions: updated.grantedPermissions,
            revokedPermissions: updated.revokedPermissions,
            reason: input.reason ?? null,
          },
        },
        tx,
      );
    });

    return this.toUserSummaryDto(updated, linkedEmpName, linkedEmpCode, linkedEmpPhone, now);
  }

  async resetUserPasswordByAdmin(
    ctx: OrgContext,
    userId: string,
    input: AdminResetPasswordRequest,
  ): Promise<ResetPasswordResult> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may reset user passwords.',
    );

    const target = await this.identityRepo.findUserById(userId);
    if (!target) throw new AppError('NOT_FOUND', 'User account not found.');
    this.assertCanManageTargetUser(ctx, target);

    const settings = await this.companyRepo.getOrganisationSettings();
    const generatedTemp =
      input.mode === 'GENERATE_TEMP' ? this.tokens.generateTemporaryPassword() : undefined;
    const rawPassword = generatedTemp ?? input.newPassword;
    if (!rawPassword) {
      throw new AppError('VALIDATION_ERROR', 'Provide a password or choose Generate Temporary Password.');
    }

    const strength = evaluatePasswordStrength(rawPassword, settings?.minPasswordLength ?? 10);
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Password does not meet security policy: ${strength.issues.join(', ')}.`,
      );
    }

    const now = this.clock.now();
    const updated: User = {
      ...target,
      passwordHash: this.hasher.hash(rawPassword),
      previousPasswordHashes: [target.passwordHash, ...target.previousPasswordHashes].slice(0, 10),
      mustChangePassword: input.requirePasswordChange,
      passwordChangedAt: now,
      failedLoginCount: 0,
      lockedUntil: null,
      lastFailedLoginAt: null,
      sessionVersion: input.revokeSessions ? target.sessionVersion + 1 : target.sessionVersion,
      updatedAt: now,
    };

    const emp = target.employeeId
      ? await this.employeeRepo.findById(ctx, target.employeeId)
      : null;

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveUser(updated, tx);
      if (input.revokeSessions) {
        await this.identityRepo.revokeUserSessions(userId, now, tx);
      }
      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: generatedTemp ? 'TEMP_PASSWORD_GENERATED' : 'ADMIN_PASSWORD_RESET',
          entityType: 'User',
          entityId: userId,
          afterJson: {
            targetEmail: target.email,
            requirePasswordChange: input.requirePasswordChange,
            sessionsRevoked: input.revokeSessions,
            reason: input.reason ?? null,
          },
        },
        tx,
      );
    });

    return {
      user: this.toUserSummaryDto(
        updated,
        emp ? `${emp.firstName} ${emp.lastName}` : null,
        emp?.employeeCode ?? null,
        emp?.phone ?? null,
        now,
      ),
      temporaryPasswordOnce: generatedTemp,
      sessionsRevoked: input.revokeSessions,
    };
  }

  async unlockUserAccount(ctx: OrgContext, userId: string): Promise<UserRoleSummaryDto> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may unlock locked accounts.',
    );

    const target = await this.identityRepo.findUserById(userId);
    if (!target) throw new AppError('NOT_FOUND', 'User account not found.');
    this.assertCanManageTargetUser(ctx, target);

    const now = this.clock.now();
    const updated: User = {
      ...target,
      failedLoginCount: 0,
      lockedUntil: null,
      lastFailedLoginAt: null,
      updatedAt: now,
    };

    const emp = target.employeeId
      ? await this.employeeRepo.findById(ctx, target.employeeId)
      : null;

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.saveUser(updated, tx);
      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: 'USER_ACCOUNT_UNLOCKED',
          entityType: 'User',
          entityId: userId,
          beforeJson: {
            failedLoginCount: target.failedLoginCount,
            lockedUntil: target.lockedUntil ? target.lockedUntil.toISOString() : null,
          },
          afterJson: { failedLoginCount: 0, lockedUntil: null },
        },
        tx,
      );
    });

    return this.toUserSummaryDto(
      updated,
      emp ? `${emp.firstName} ${emp.lastName}` : null,
      emp?.employeeCode ?? null,
      emp?.phone ?? null,
      now,
    );
  }

  async revokeUserSessionsByAdmin(
    ctx: OrgContext,
    userId: string,
    input: RevokeUserSessionsRequest,
  ): Promise<{ readonly revokedAll: boolean }> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may revoke user sessions.',
    );

    const target = await this.identityRepo.findUserById(userId);
    if (!target) throw new AppError('NOT_FOUND', 'User account not found.');
    this.assertCanManageTargetUser(ctx, target);

    const now = this.clock.now();
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (input.sessionId) {
        const session = await this.identityRepo.findSessionById(input.sessionId);
        if (!session || session.userId !== userId) {
          throw new AppError('NOT_FOUND', 'Target session not found.');
        }
        await this.identityRepo.revokeSessionById(input.sessionId, now, tx);
      } else {
        await this.identityRepo.saveUser(
          { ...target, sessionVersion: target.sessionVersion + 1, updatedAt: now },
          tx,
        );
        await this.identityRepo.revokeUserSessions(userId, now, tx);
      }

      await this.audit.record(
        ctx,
        {
          module: 'SECURITY',
          action: 'ADMIN_SESSION_REVOKED',
          entityType: input.sessionId ? 'UserSession' : 'User',
          entityId: input.sessionId ?? userId,
          afterJson: {
            targetUserId: userId,
            revokedAll: !input.sessionId,
            reason: input.reason ?? null,
          },
        },
        tx,
      );
    });

    return { revokedAll: !input.sessionId };
  }

  async deleteUserByAdmin(
    ctx: OrgContext,
    userId: string,
  ): Promise<{ readonly deletedUserId: string; readonly email: string }> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may permanently delete user accounts.',
    );
    if (ctx.role !== 'OWNER' && ctx.role !== 'ADMIN') {
      throw new AppError(
        'FORBIDDEN',
        'Only Owner or Admin may permanently delete user accounts.',
      );
    }

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      throw new AppError('NOT_FOUND', 'User account not found.');
    }

    const target = await this.identityRepo.findUserById(userId);
    if (!target) {
      throw new AppError('NOT_FOUND', 'User account not found.');
    }

    if (ctx.actorUserId === userId) {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        'You cannot permanently delete your own active account.',
      );
    }

    this.assertCanManageTargetUser(ctx, target);

    if (target.role === 'OWNER' && target.status === 'ACTIVE') {
      const activeOwners = await this.identityRepo.countActiveOwners();
      if (activeOwners <= 1) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'At least one active Organisation Owner account must remain.',
        );
      }
    }

    const now = this.clock.now();
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.identityRepo.revokeUserSessions(userId, now, tx);
      await this.identityRepo.deleteUser(userId, tx);
      await this.audit.record(
        ctx,
        {
          module: 'USERS',
          action: 'USER_ACCOUNT_DELETED',
          entityType: 'User',
          entityId: userId,
          beforeJson: {
            fullName: target.fullName,
            email: target.email,
            role: target.role,
            status: target.status,
            employeeId: target.employeeId,
          },
          afterJson: {
            deleted: true,
          },
        },
        tx,
      );
    });

    return {
      deletedUserId: userId,
      email: target.email,
    };
  }

  async listAuthActivity(
    ctx: OrgContext,
    filter: LoginAttemptFilter & { readonly action?: string },
    pagination: PaginationParams,
    preloadedUserDirectory?: readonly { readonly id: string; readonly role: OrgRole }[],
  ): Promise<{
    readonly loginAttempts: PaginatedResult<LoginAttemptDto>;
    readonly securityEvents: readonly {
      id: string;
      action: string;
      module: string;
      actorUserId: string | null;
      actorRole: string;
      entityType: string;
      entityId: string | null;
      ipAddress: string | null;
      occurredAt: string;
    }[];
  }> {
    authorizeAnyPermission(
      ctx,
      ['users:manage', 'users:employees:manage'],
      'Only Owner or authorised Admin may view authentication & login activity.',
    );

    const isOwnerActor = hasPermission(ctx, 'users:manage');
    const [allUsers, attemptsPage, logsPage] = await Promise.all([
      preloadedUserDirectory
        ? Promise.resolve(preloadedUserDirectory)
        : this.identityRepo.listUserDirectory(),
      this.identityRepo.listLoginAttempts(filter, pagination),
      // Admins view AUTH/SECURITY/USERS audit events for non-Owner accounts cleanly
      this.listFilteredSecurityEvents(ctx, filter, isOwnerActor),
    ]);

    const ownerUserIds = new Set(allUsers.filter((u) => u.role === 'OWNER').map((u) => u.id));
    const filteredAttempts = isOwnerActor
      ? attemptsPage.items
      : attemptsPage.items.filter((a) => !a.userId || !ownerUserIds.has(a.userId));

    return {
      loginAttempts: buildPaginatedResult(
        filteredAttempts.map(this.toLoginAttemptDto),
        isOwnerActor ? attemptsPage.totalItems : filteredAttempts.length,
        attemptsPage.page,
        attemptsPage.pageSize,
      ),
      securityEvents: logsPage,
    };
  }

  // ===========================================================================
  // FORGOT PASSWORD, RESET PASSWORD & INVITE ACCEPTANCE (NO EMAIL VERIFICATION)
  // ===========================================================================

  async requestPasswordReset(
    email: string,
    requestId: string,
  ): Promise<{ accepted: true; devResetTokenPreview?: string }> {
    this.assertModeAllowed();
    const user = await this.identityRepo.findUserByEmail(email);
    if (!user || user.status !== 'ACTIVE') {
      return { accepted: true };
    }

    const tokenPair = this.tokens.generateOpaqueToken();
    const now = this.clock.now();
    await this.uow.runInTransaction(async (tx) => {
      await this.identityRepo.createPasswordResetToken(
        {
          id: this.ids.nextId(),
          userId: user.id,
          tokenHash: tokenPair.hash,
          expiresAt: new Date(now.getTime() + 15 * 60 * 1000),
          usedAt: null,
          createdAt: now,
        },
        tx,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          role: user.role,
          requestId,
          ipAddress: null,
        },
        {
          module: 'AUTH',
          action: 'PASSWORD_RESET_REQUESTED',
          entityType: 'User',
          entityId: user.id,
        },
        tx,
      );
    });

    return { accepted: true, devResetTokenPreview: tokenPair.raw };
  }

  async confirmPasswordReset(
    rawToken: string,
    newPassword: string,
    requestId: string,
  ): Promise<{ reset: true }> {
    this.assertModeAllowed();
    const tokenHash = this.tokens.sha256Hex(rawToken);
    const tokenRecord = await this.identityRepo.findPasswordResetByHash(tokenHash);
    const now = this.clock.now();

    if (!tokenRecord || tokenRecord.usedAt !== null || tokenRecord.expiresAt <= now) {
      throw new AppError('VALIDATION_ERROR', 'Password reset token is invalid or expired.');
    }

    const [user, settings] = await Promise.all([
      this.identityRepo.findUserById(tokenRecord.userId),
      this.companyRepo.getOrganisationSettings(),
    ]);
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError('FORBIDDEN', 'User account is unavailable.');
    }

    const strength = evaluatePasswordStrength(newPassword, settings?.minPasswordLength ?? 10);
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `New password does not meet complexity rules: ${strength.issues.join(', ')}.`,
      );
    }

    const reuseCount = settings?.enforcePasswordReuseCount ?? 3;
    const recentHashes = [user.passwordHash, ...user.previousPasswordHashes].slice(0, reuseCount);
    for (const h of recentHashes) {
      if (this.hasher.verify(newPassword, h)) {
        throw new AppError('VALIDATION_ERROR', 'New password cannot reuse a recent password.');
      }
    }

    await this.uow.runInTransaction(async (tx) => {
      await this.identityRepo.savePasswordResetToken({ ...tokenRecord, usedAt: now }, tx);
      await this.identityRepo.saveUser(
        {
          ...user,
          passwordHash: this.hasher.hash(newPassword),
          previousPasswordHashes: [user.passwordHash, ...user.previousPasswordHashes].slice(0, 10),
          mustChangePassword: false,
          passwordChangedAt: now,
          failedLoginCount: 0,
          lockedUntil: null,
          lastFailedLoginAt: null,
          sessionVersion: user.sessionVersion + 1,
          updatedAt: now,
        },
        tx,
      );
      await this.identityRepo.revokeUserSessions(user.id, now, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          role: user.role,
          requestId,
          ipAddress: null,
        },
        {
          module: 'AUTH',
          action: 'PASSWORD_RESET_COMPLETED',
          entityType: 'User',
          entityId: user.id,
        },
        tx,
      );
    });

    return { reset: true };
  }

  async previewInvite(rawToken: string): Promise<InvitePreviewDto> {
    this.assertModeAllowed();
    const tokenHash = this.tokens.sha256Hex(rawToken);
    const invite = await this.identityRepo.findInviteByTokenHash(tokenHash);
    const now = this.clock.now();

    if (!invite || invite.usedAt !== null || invite.revokedAt !== null || invite.expiresAt <= now) {
      throw new AppError('NOT_FOUND', 'Invitation link is invalid, revoked, or expired.');
    }

    const settings = await this.companyRepo.getOrganisationSettings();
    const tempCtx: OrgContext = {
      actorUserId: invite.createdByUserId,
      email: invite.email,
      fullName: 'Invite Preview',
      role: 'OWNER',
      permissions: resolveEffectivePermissions('OWNER'),
      employeeId: null,
      orgTimezone: settings?.timezone ?? 'Asia/Kolkata',
      orgCurrency: settings?.currency ?? 'INR',
      requestId: 'invite_preview',
    };

    const employee = invite.employeeId
      ? await this.employeeRepo.findById(tempCtx, invite.employeeId)
      : null;

    return {
      email: invite.email,
      organisationName: settings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.',
      role: invite.role,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}` : null,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  async acceptInvite(
    input: AcceptInviteRequest,
    meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
  ): Promise<AuthSessionResult> {
    this.assertModeAllowed();
    const tokenHash = this.tokens.sha256Hex(input.token);
    const invite = await this.identityRepo.findInviteByTokenHash(tokenHash);
    const now = this.clock.now();

    if (!invite || invite.usedAt !== null || invite.revokedAt !== null || invite.expiresAt <= now) {
      throw new AppError('VALIDATION_ERROR', 'Invitation token is invalid, revoked, or expired.');
    }

    const [user, settings] = await Promise.all([
      this.identityRepo.findUserById(invite.userId),
      this.companyRepo.getOrganisationSettings(),
    ]);
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError('NOT_FOUND', 'Invited user record was not found or suspended.');
    }

    const strength = evaluatePasswordStrength(input.password, settings?.minPasswordLength ?? 10);
    if (!strength.meetsMinimum) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Password does not meet complexity rules: ${strength.issues.join(', ')}.`,
      );
    }

    const permissions = resolveEffectivePermissions(
      user.role,
      user.grantedPermissions,
      user.revokedPermissions,
    );
    const orgCtx: OrgContext = {
      actorUserId: user.id,
      email: user.email,
      fullName: input.fullName,
      role: user.role,
      permissions,
      employeeId: user.employeeId,
      orgTimezone: settings?.timezone ?? 'Asia/Kolkata',
      orgCurrency: settings?.currency ?? 'INR',
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    };

    const sessionId = this.ids.nextId();
    const ttlSec = this.resolveSessionTtlSeconds(settings);
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);
    const tabToken = this.tokens.generateOpaqueToken().raw;
    const tid = this.tokens.sha256Hex(tabToken);
    const parsedUa = parseUserAgentSummary(meta.userAgent);
    const session: UserSession = {
      id: sessionId,
      userId: user.id,
      tokenFamily: this.ids.nextId(),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      deviceLabel: parsedUa.deviceLabel,
      browserName: parsedUa.browserName,
      rememberMe: false,
      expiresAt,
      revokedAt: null,
      lastSeenAt: now,
      createdAt: now,
    };

    const updatedUser: User = {
      ...user,
      fullName: input.fullName,
      passwordHash: this.hasher.hash(input.password),
      mustChangePassword: false,
      passwordChangedAt: now,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: now,
      updatedAt: now,
    };

    await this.uow.runInTransaction(async (tx) => {
      await this.identityRepo.saveInviteToken({ ...invite, usedAt: now }, tx);
      await this.identityRepo.saveUser(updatedUser, tx);

      if (invite.employeeId) {
        const employee = await this.employeeRepo.findById(orgCtx, invite.employeeId);
        if (employee && employee.status === 'INVITED') {
          await this.employeeRepo.save(
            orgCtx,
            {
              ...employee,
              status: 'ACTIVE',
              version: employee.version + 1,
              updatedAt: now,
            },
            employee.version,
            tx,
          );
        }
      }

      await this.identityRepo.createSession(session, tx);
      await this.audit.record(
        orgCtx,
        {
          module: 'AUTH',
          action: 'INVITE_ACCEPTED',
          entityType: 'User',
          entityId: user.id,
          afterJson: {
            employeeId: invite.employeeId,
            role: user.role,
          },
        },
        tx,
      );
    });

    const signedToken = await this.tokens.signSessionToken({
      sid: sessionId,
      sub: user.id,
      role: user.role,
      ver: user.sessionVersion,
      tid,
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(expiresAt.getTime() / 1000),
    });

    const actor = await this.buildActorDto(updatedUser);
    return { actor, signedToken, tabToken, expiresAt };
  }

  async logout(
    sessionId: string,
    meta?: { requestId?: string; ipAddress?: string | null },
  ): Promise<void> {
    this.assertModeAllowed();
    const found = await this.identityRepo.findSessionWithUserById(sessionId);
    if (found && found.session.revokedAt === null) {
      const { session: existing, user } = found;
      const now = this.clock.now();
      await this.uow.runInTransaction(async (tx) => {
        await this.identityRepo.revokeSessionById(sessionId, now, tx);
        await this.audit.record(
          {
            actorUserId: user.id,
            role: user.role,
            requestId: meta?.requestId ?? this.ids.nextId(),
            ipAddress: meta?.ipAddress ?? existing.ipAddress,
          },
          {
            module: 'AUTH',
            action: 'USER_LOGOUT',
            entityType: 'UserSession',
            entityId: sessionId,
          },
          tx,
        );
      });
    }
  }

  // ===========================================================================
  // PRIVATE HELPERS & INVARIANTS
  // ===========================================================================

  private assertCanManageTargetUser(
    ctx: OrgContext,
    target: User,
    requestedRole?: OrgRole,
  ): void {
    const isOwnerActor = hasPermission(ctx, 'users:manage');
    if (target.role === 'OWNER' && !isOwnerActor) {
      throw new AppError(
        'FORBIDDEN',
        'Only the Organisation Owner may view or modify Owner accounts.',
      );
    }
    if (requestedRole === 'OWNER' && !isOwnerActor) {
      throw new AppError(
        'FORBIDDEN',
        'Only the Organisation Owner may assign the OWNER role.',
      );
    }
  }

  private assertAdminCapabilityBounds(
    granted: readonly PermissionCapability[],
    revoked: readonly PermissionCapability[],
  ): void {
    for (const cap of [...granted, ...revoked]) {
      if (RESTRICTED_NON_OWNER_CAPABILITIES.has(cap)) {
        throw new AppError(
          'FORBIDDEN',
          `Only the Organisation Owner may assign or revoke restricted capability "${cap}".`,
        );
      }
    }
  }

  private verifyBoundTabToken(expectedTid: string, suppliedTabToken?: string | null): boolean {
    if (!suppliedTabToken || suppliedTabToken.length < 16) return false;
    const suppliedTid = this.tokens.sha256Hex(suppliedTabToken);
    const a = Buffer.from(expectedTid, 'utf8');
    const b = Buffer.from(suppliedTid, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private resolveSessionTtlSeconds(
    settings: { sessionMaxAgeMinutes: number } | null,
  ): number {
    if (settings?.sessionMaxAgeMinutes) {
      return Math.min(Math.max(settings.sessionMaxAgeMinutes, 1), 1440) * 60;
    }
    return Math.min(this.sessionTtlSeconds, 24 * 60 * 60);
  }

  private async issueSessionAndAudit(
    user: User,
    settings: Awaited<ReturnType<CompanyStructureRepository['getOrganisationSettings']>>,
    meta: {
      ipAddress: string | null;
      userAgent: string | null;
      requestId: string;
      auditAction: string;
    },
    extraTxOps?: (tx: Parameters<Parameters<UnitOfWork['runInTransaction']>[0]>[0]) => Promise<void>,
  ): Promise<AuthSessionResult> {
    const now = this.clock.now();
    const ttlSeconds = this.resolveSessionTtlSeconds(settings);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const parsedUa = parseUserAgentSummary(meta.userAgent);
    const tabToken = this.tokens.generateOpaqueToken().raw;
    const tid = this.tokens.sha256Hex(tabToken);

    const session: UserSession = {
      id: this.ids.nextId(),
      userId: user.id,
      tokenFamily: this.ids.nextId(),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      deviceLabel: parsedUa.deviceLabel,
      browserName: parsedUa.browserName,
      rememberMe: false,
      expiresAt,
      revokedAt: null,
      lastSeenAt: now,
      createdAt: now,
    };

    const updatedUser: User = {
      ...user,
      failedLoginCount: 0,
      lockedUntil: null,
      lastFailedLoginAt: null,
      lastLoginAt: now,
      updatedAt: now,
    };

    await this.uow.runInTransaction(async (tx) => {
      if (extraTxOps) {
        await extraTxOps(tx);
      }
      await this.identityRepo.createSession(session, tx);
      await this.identityRepo.saveUser(updatedUser, tx);
      await this.identityRepo.createLoginAttempt(
        {
          id: this.ids.nextId(),
          email: user.email,
          userId: user.id,
          outcome: 'SUCCEEDED',
          failureReason: null,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          occurredAt: now,
        },
        tx,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          role: user.role,
          requestId: meta.requestId,
          ipAddress: meta.ipAddress,
        },
        {
          module: 'AUTH',
          action: meta.auditAction,
          entityType: 'UserSession',
          entityId: session.id,
          afterJson: {
            email: user.email,
            role: user.role,
            deviceLabel: session.deviceLabel,
            rememberMe: false,
          },
        },
        tx,
      );
    });

    const signedToken = await this.tokens.signSessionToken({
      sid: session.id,
      sub: user.id,
      role: user.role,
      ver: user.sessionVersion,
      tid,
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(expiresAt.getTime() / 1000),
    });

    const actor = await this.buildActorDto(updatedUser);
    return { actor, signedToken, tabToken, expiresAt };
  }

  private async recordFailedLogin(
    user: User | null,
    email: string,
    outcome: 'INVALID_CREDENTIALS' | 'ACCOUNT_LOCKED' | 'ACCOUNT_SUSPENDED',
    failureReason: string,
    meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
    now: Date,
  ): Promise<void> {
    await this.uow.runInTransaction(async (tx) => {
      await this.identityRepo.createLoginAttempt(
        {
          id: this.ids.nextId(),
          email,
          userId: user?.id ?? null,
          outcome,
          failureReason,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          occurredAt: now,
        },
        tx,
      );
      await this.audit.record(
        {
          actorUserId: user?.id ?? null,
          role: user?.role ?? 'ANONYMOUS',
          requestId: meta.requestId,
          ipAddress: meta.ipAddress,
        },
        {
          module: 'AUTH',
          action: 'USER_LOGIN_FAILED',
          entityType: 'User',
          entityId: user?.id ?? null,
          afterJson: { outcome, failureReason },
        },
        tx,
      );
    });
  }

  private async listFilteredSecurityEvents(
    ctx: OrgContext,
    filter: LoginAttemptFilter & { readonly action?: string },
    isOwnerActor: boolean,
  ) {
    // Use Owner-equivalent internal context on AuditService strictly after permission verification above,
    // then scope non-OWNER events out when Admin is inspecting.
    const adminScopeCtx: OrgContext = isOwnerActor
      ? ctx
      : {
          ...ctx,
          permissions: [...ctx.permissions, 'audit:read'],
        };

    const page = await this.audit.listLogs(
      adminScopeCtx,
      {
        action: filter.action,
        fromDate: filter.fromDate ? asLocalDate(filter.fromDate) : undefined,
        toDate: filter.toDate ? asLocalDate(filter.toDate) : undefined,
      },
      { page: 1, pageSize: 50 },
      { skipActorNames: true },
    );

    const authModules = new Set(['AUTH', 'USERS', 'SECURITY']);
    return page.items
      .filter((l) => authModules.has(l.module))
      .filter((l) => (isOwnerActor ? true : l.actorRole !== 'OWNER'))
      .map((l) => ({
        id: l.id,
        action: l.action,
        module: l.module,
        actorUserId: l.actorUserId,
        actorRole: l.actorRole,
        entityType: l.entityType,
        entityId: l.entityId,
        ipAddress: l.ipAddress,
        occurredAt: l.occurredAt,
      }));
  }

  private buildSystemUserContext(
    user: User,
    settings: Awaited<ReturnType<CompanyStructureRepository['getOrganisationSettings']>>,
    requestId: string,
    ipAddress: string | null,
  ): OrgContext {
    return {
      actorUserId: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      permissions: resolveEffectivePermissions(
        user.role,
        user.grantedPermissions,
        user.revokedPermissions,
      ),
      employeeId: user.employeeId,
      orgTimezone: settings?.timezone ?? 'Asia/Kolkata',
      orgCurrency: settings?.currency ?? 'INR',
      requestId,
      ipAddress,
    };
  }

  private async buildActorDto(user: User): Promise<ActorSessionDto> {
    const settings = await this.companyRepo.getOrganisationSettings();
    const permissions = resolveEffectivePermissions(
      user.role,
      user.grantedPermissions,
      user.revokedPermissions,
    );
    return {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      profileImageUrl: user.profileImageUrl,
      role: user.role,
      permissions: [...permissions],
      employeeId: user.employeeId,
      organisationName: settings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.',
      timezone: settings?.timezone ?? 'Asia/Kolkata',
      currency: settings?.currency ?? 'INR',
      mustChangePassword: user.mustChangePassword,
      mfaEnabled: user.mfaEnabled,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    };
  }

  private toSessionDto(session: UserSession, currentSessionId: string): UserSessionDto {
    return {
      id: session.id,
      deviceLabel: session.deviceLabel ?? parseUserAgentSummary(session.userAgent).deviceLabel,
      browserName: session.browserName ?? parseUserAgentSummary(session.userAgent).browserName,
      ipAddress: session.ipAddress,
      rememberMe: session.rememberMe,
      isCurrent: session.id === currentSessionId,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: session.lastSeenAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      revokedAt: session.revokedAt ? session.revokedAt.toISOString() : null,
    };
  }

  private toLoginAttemptDto(attempt: {
    readonly id: string;
    readonly email: string;
    readonly userId: string | null;
    readonly outcome: string;
    readonly failureReason: string | null;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
    readonly occurredAt: Date;
  }): LoginAttemptDto {
    return {
      id: attempt.id,
      email: attempt.email,
      userId: attempt.userId,
      outcome: attempt.outcome,
      failureReason: attempt.failureReason,
      ipAddress: attempt.ipAddress,
      userAgent: attempt.userAgent,
      occurredAt: attempt.occurredAt.toISOString(),
    };
  }

  private toUserSummaryDto(
    user: User,
    employeeName: string | null,
    employeeCode: string | null,
    phone: string | null,
    now: Date,
  ): UserRoleSummaryDto {
    const effective = resolveEffectivePermissions(
      user.role,
      user.grantedPermissions,
      user.revokedPermissions,
    );
    const isLocked = Boolean(user.lockedUntil && user.lockedUntil > now);
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      profileImageUrl: user.profileImageUrl,
      role: user.role,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      isLocked,
      lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
      failedLoginCount: user.failedLoginCount,
      mfaEnabled: user.mfaEnabled,
      employeeId: user.employeeId,
      employeeCode,
      employeeName,
      phone,
      grantedPermissions: [...user.grantedPermissions],
      revokedPermissions: [...user.revokedPermissions],
      effectivePermissions: [...effective],
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      createdAt: user.createdAt.toISOString(),
    };
  }
}
