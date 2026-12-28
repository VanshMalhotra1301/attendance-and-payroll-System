import {
  Prisma,
  type InviteToken as PrismaInviteToken,
  type LoginAttempt as PrismaLoginAttempt,
  type MfaConfiguration as PrismaMfaConfiguration,
  type MfaRecoveryCode as PrismaMfaRecoveryCode,
  type PasswordResetToken as PrismaPasswordResetToken,
  type User as PrismaUser,
  type UserSession as PrismaUserSession,
} from '@prisma/client';
import { AppError } from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type TransactionScope,
} from '@shared/persistence';
import type { PermissionCapability } from '@shared/security/permissions';
import type {
  InviteToken,
  LoginAttempt,
  LoginAttemptOutcome,
  MfaConfiguration,
  MfaRecoveryCode,
  PasswordResetToken,
  User,
  UserSession,
} from '@modules/identity/domain/identity';
import type {
  IdentityRepository,
  LoginAttemptFilter,
  UserDirectoryEntry,
} from '@modules/identity/repository/identity.repository';
import { fetchPaginatedRows, mapPrismaConflictError, toJsonSafe } from './prisma-helpers';
import type { PrismaUnitOfWork } from './prisma-unit-of-work';

function mapUser(row: PrismaUser): User {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    fullName: row.fullName,
    profileImageUrl: row.profileImageUrl,
    role: row.role,
    employeeId: row.employeeId,
    grantedPermissions: Array.isArray(row.grantedPermissionsJson)
      ? (row.grantedPermissionsJson as PermissionCapability[])
      : [],
    revokedPermissions: Array.isArray(row.revokedPermissionsJson)
      ? (row.revokedPermissionsJson as PermissionCapability[])
      : [],
    status: row.status,
    mustChangePassword: row.mustChangePassword,
    passwordChangedAt: row.passwordChangedAt,
    previousPasswordHashes: Array.isArray(row.previousPasswordHashesJson)
      ? (row.previousPasswordHashesJson as string[])
      : [],
    failedLoginCount: row.failedLoginCount,
    lockedUntil: row.lockedUntil,
    lastFailedLoginAt: row.lastFailedLoginAt,
    mfaEnabled: row.mfaEnabled,
    sessionVersion: row.sessionVersion,
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapSession(row: PrismaUserSession): UserSession {
  return {
    id: row.id,
    userId: row.userId,
    tokenFamily: row.tokenFamily,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    deviceLabel: row.deviceLabel,
    browserName: row.browserName,
    rememberMe: row.rememberMe,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
  };
}

function mapInvite(row: PrismaInviteToken): InviteToken {
  return {
    id: row.id,
    userId: row.userId,
    employeeId: row.employeeId,
    role: row.role,
    email: row.email,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt,
    revokedAt: row.revokedAt,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
  };
}

function mapResetToken(row: PrismaPasswordResetToken): PasswordResetToken {
  return {
    id: row.id,
    userId: row.userId,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt,
    createdAt: row.createdAt,
  };
}

function mapLoginAttempt(row: PrismaLoginAttempt): LoginAttempt {
  return {
    id: row.id,
    email: row.email,
    userId: row.userId,
    outcome: row.outcome as LoginAttemptOutcome,
    failureReason: row.failureReason,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    occurredAt: row.occurredAt,
  };
}

function mapMfaConfig(row: PrismaMfaConfiguration): MfaConfiguration {
  return {
    id: row.id,
    userId: row.userId,
    encryptedSecret: row.encryptedSecret,
    pendingSecretEncrypted: row.pendingSecretEncrypted,
    isEnabled: row.isEnabled,
    enabledAt: row.enabledAt,
    lastVerifiedStep: row.lastVerifiedStep,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRecoveryCode(row: PrismaMfaRecoveryCode): MfaRecoveryCode {
  return {
    id: row.id,
    userId: row.userId,
    codeHash: row.codeHash,
    usedAt: row.usedAt,
    createdAt: row.createdAt,
  };
}

export class PrismaIdentityRepository implements IdentityRepository {
  constructor(private readonly uow: PrismaUnitOfWork) {}

  async listUsers(): Promise<readonly User[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.user.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(mapUser);
  }

  async listUserDirectory(): Promise<readonly UserDirectoryEntry[]> {
    const db = this.uow.resolveExecutor();
    return db.user.findMany({
      select: { id: true, fullName: true, email: true, role: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findUserById(userId: string): Promise<User | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.user.findUnique({ where: { id: userId } });
    return row ? mapUser(row) : null;
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    return row ? mapUser(row) : null;
  }

  async findUserByEmployeeId(employeeId: string): Promise<User | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.user.findUnique({ where: { employeeId } });
    return row ? mapUser(row) : null;
  }

  async countActiveOwners(): Promise<number> {
    const db = this.uow.resolveExecutor();
    return db.user.count({ where: { role: 'OWNER', status: 'ACTIVE' } });
  }

  async saveUser(user: User, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      email: user.email.trim().toLowerCase(),
      passwordHash: user.passwordHash,
      fullName: user.fullName,
      profileImageUrl: user.profileImageUrl,
      role: user.role,
      employeeId: user.employeeId,
      grantedPermissionsJson: toJsonSafe(user.grantedPermissions),
      revokedPermissionsJson: toJsonSafe(user.revokedPermissions),
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      passwordChangedAt: user.passwordChangedAt,
      previousPasswordHashesJson: toJsonSafe(user.previousPasswordHashes),
      failedLoginCount: user.failedLoginCount,
      lockedUntil: user.lockedUntil,
      lastFailedLoginAt: user.lastFailedLoginAt,
      mfaEnabled: user.mfaEnabled,
      sessionVersion: user.sessionVersion,
      lastLoginAt: user.lastLoginAt,
      updatedAt: user.updatedAt,
    };

    try {
      await db.user.upsert({
        where: { id: user.id },
        create: {
          id: user.id,
          createdAt: user.createdAt,
          ...payload,
        },
        update: payload,
      });
    } catch (error) {
      mapPrismaConflictError(error, `User email "${user.email}" or employee link already exists.`);
    }
  }

  async createSession(session: UserSession, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.userSession.create({
      data: {
        id: session.id,
        userId: session.userId,
        tokenFamily: session.tokenFamily,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        deviceLabel: session.deviceLabel,
        browserName: session.browserName,
        rememberMe: session.rememberMe,
        expiresAt: session.expiresAt,
        revokedAt: session.revokedAt,
        lastSeenAt: session.lastSeenAt,
        createdAt: session.createdAt,
      },
    });
  }

  async findSessionById(sessionId: string): Promise<UserSession | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.userSession.findUnique({ where: { id: sessionId } });
    return row ? mapSession(row) : null;
  }

  async findSessionWithUserById(
    sessionId: string,
  ): Promise<{ readonly session: UserSession; readonly user: User } | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.userSession.findUnique({
      where: { id: sessionId },
      include: { user: true },
    });
    if (!row) return null;
    return {
      session: mapSession(row),
      user: mapUser(row.user),
    };
  }

  async listSessionsForUser(userId: string, includeRevoked = false): Promise<readonly UserSession[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.userSession.findMany({
      where: {
        userId,
        ...(includeRevoked ? {} : { revokedAt: null }),
      },
      orderBy: { lastSeenAt: 'desc' },
    });
    return rows.map(mapSession);
  }

  async updateSession(session: UserSession, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.userSession.update({
      where: { id: session.id },
      data: {
        revokedAt: session.revokedAt,
        lastSeenAt: session.lastSeenAt,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        deviceLabel: session.deviceLabel,
        browserName: session.browserName,
      },
    });
  }

  async touchSessionActivity(
    sessionId: string,
    lastSeenAt: Date,
    ipAddress: string | null,
    expiresAt?: Date,
  ): Promise<void> {
    const db = this.uow.resolveExecutor();
    await db.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: {
        lastSeenAt,
        ...(ipAddress ? { ipAddress } : {}),
        ...(expiresAt ? { expiresAt } : {}),
      },
    });
  }

  async setSessionClosingGrace(sessionId: string, graceExpiresAt: Date): Promise<void> {
    const db = this.uow.resolveExecutor();
    await db.userSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
        expiresAt: { gt: graceExpiresAt },
      },
      data: { expiresAt: graceExpiresAt },
    });
  }

  async revokeSessionById(sessionId: string, revokedAt: Date, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt },
    });
  }

  async revokeUserSessions(userId: string, revokedAt: Date, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
  }

  async revokeOtherUserSessions(
    userId: string,
    keepSessionId: string,
    revokedAt: Date,
    tx?: TransactionScope,
  ): Promise<number> {
    const db = this.uow.resolveExecutor(tx);
    const res = await db.userSession.updateMany({
      where: { userId, id: { not: keepSessionId }, revokedAt: null },
      data: { revokedAt },
    });
    return res.count;
  }

  async createInviteToken(invite: InviteToken, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.inviteToken.create({
      data: {
        id: invite.id,
        userId: invite.userId,
        employeeId: invite.employeeId,
        role: invite.role,
        email: invite.email.trim().toLowerCase(),
        tokenHash: invite.tokenHash,
        expiresAt: invite.expiresAt,
        usedAt: invite.usedAt,
        revokedAt: invite.revokedAt,
        createdByUserId: invite.createdByUserId,
        createdAt: invite.createdAt,
      },
    });
  }

  async findInviteByTokenHash(tokenHash: string): Promise<InviteToken | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.inviteToken.findUnique({ where: { tokenHash } });
    return row ? mapInvite(row) : null;
  }

  async listInvitesForEmployee(employeeId: string): Promise<readonly InviteToken[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.inviteToken.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapInvite);
  }

  async saveInviteToken(invite: InviteToken, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.inviteToken.upsert({
      where: { id: invite.id },
      create: {
        id: invite.id,
        userId: invite.userId,
        employeeId: invite.employeeId,
        role: invite.role,
        email: invite.email.trim().toLowerCase(),
        tokenHash: invite.tokenHash,
        expiresAt: invite.expiresAt,
        usedAt: invite.usedAt,
        revokedAt: invite.revokedAt,
        createdByUserId: invite.createdByUserId,
        createdAt: invite.createdAt,
      },
      update: {
        usedAt: invite.usedAt,
        revokedAt: invite.revokedAt,
      },
    });
  }

  async createPasswordResetToken(token: PasswordResetToken, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.passwordResetToken.create({
      data: {
        id: token.id,
        userId: token.userId,
        tokenHash: token.tokenHash,
        expiresAt: token.expiresAt,
        usedAt: token.usedAt,
        createdAt: token.createdAt,
      },
    });
  }

  async findPasswordResetByHash(tokenHash: string): Promise<PasswordResetToken | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.passwordResetToken.findUnique({ where: { tokenHash } });
    return row ? mapResetToken(row) : null;
  }

  async savePasswordResetToken(token: PasswordResetToken, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.passwordResetToken.upsert({
      where: { id: token.id },
      create: {
        id: token.id,
        userId: token.userId,
        tokenHash: token.tokenHash,
        expiresAt: token.expiresAt,
        usedAt: token.usedAt,
        createdAt: token.createdAt,
      },
      update: {
        usedAt: token.usedAt,
      },
    });
  }

  async createLoginAttempt(attempt: LoginAttempt, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.loginAttempt.create({
      data: {
        id: attempt.id,
        email: attempt.email.trim().toLowerCase(),
        userId: attempt.userId,
        outcome: attempt.outcome,
        failureReason: attempt.failureReason,
        ipAddress: attempt.ipAddress,
        userAgent: attempt.userAgent,
        occurredAt: attempt.occurredAt,
      },
    });
  }

  async listLoginAttempts(
    filter: LoginAttemptFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<LoginAttempt>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.LoginAttemptWhereInput = {};
    if (filter.userId) where.userId = filter.userId;
    if (filter.email?.trim()) {
      where.email = { contains: filter.email.trim().toLowerCase(), mode: 'insensitive' };
    }
    if (filter.outcome) where.outcome = filter.outcome;
    if (filter.fromDate || filter.toDate) {
      where.occurredAt = {
        ...(filter.fromDate ? { gte: new Date(`${filter.fromDate}T00:00:00.000Z`) } : {}),
        ...(filter.toDate ? { lte: new Date(`${filter.toDate}T23:59:59.999Z`) } : {}),
      };
    }

    const { rows, total } = await fetchPaginatedRows(
      pagination,
      (skip, take) =>
        db.loginAttempt.findMany({
          where,
          orderBy: { occurredAt: 'desc' },
          skip,
          take,
        }),
      () => db.loginAttempt.count({ where }),
    );

    return buildPaginatedResult(
      rows.map(mapLoginAttempt),
      total,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findMfaByUserId(userId: string): Promise<MfaConfiguration | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.mfaConfiguration.findUnique({ where: { userId } });
    return row ? mapMfaConfig(row) : null;
  }

  async saveMfaConfiguration(config: MfaConfiguration, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.mfaConfiguration.upsert({
      where: { userId: config.userId },
      create: {
        id: config.id,
        userId: config.userId,
        encryptedSecret: config.encryptedSecret,
        pendingSecretEncrypted: config.pendingSecretEncrypted,
        isEnabled: config.isEnabled,
        enabledAt: config.enabledAt,
        lastVerifiedStep: config.lastVerifiedStep,
        createdAt: config.createdAt,
        updatedAt: config.updatedAt,
      },
      update: {
        encryptedSecret: config.encryptedSecret,
        pendingSecretEncrypted: config.pendingSecretEncrypted,
        isEnabled: config.isEnabled,
        enabledAt: config.enabledAt,
        lastVerifiedStep: config.lastVerifiedStep,
        updatedAt: config.updatedAt,
      },
    });
  }

  async listRecoveryCodes(userId: string): Promise<readonly MfaRecoveryCode[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.mfaRecoveryCode.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapRecoveryCode);
  }

  async replaceRecoveryCodes(
    userId: string,
    codes: readonly MfaRecoveryCode[],
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.mfaRecoveryCode.deleteMany({ where: { userId } });
    if (codes.length > 0) {
      await db.mfaRecoveryCode.createMany({
        data: codes.map((c) => ({
          id: c.id,
          userId: c.userId,
          codeHash: c.codeHash,
          usedAt: c.usedAt,
          createdAt: c.createdAt,
        })),
      });
    }
  }

  async markRecoveryCodeUsed(codeId: string, usedAt: Date, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.mfaRecoveryCode.update({
      where: { id: codeId },
      data: { usedAt },
    });
  }

  async deleteUser(userId: string, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    try {
      await db.user.delete({ where: { id: userId } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new AppError('NOT_FOUND', 'User account not found.');
      }
      mapPrismaConflictError(error, 'Unable to delete user due to related database constraints.');
    }
  }
}
