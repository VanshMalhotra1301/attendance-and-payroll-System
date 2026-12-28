import type { OrgRole } from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import type {
  InviteToken,
  LoginAttempt,
  MfaConfiguration,
  MfaRecoveryCode,
  PasswordResetToken,
  User,
  UserSession,
} from '../domain/identity';

export interface LoginAttemptFilter {
  readonly userId?: string;
  readonly email?: string;
  readonly outcome?: string;
  readonly fromDate?: string;
  readonly toDate?: string;
}

export interface UserDirectoryEntry {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly role: OrgRole;
}

export interface IdentityRepository {
  listUsers(): Promise<readonly User[]>;
  listUserDirectory(): Promise<readonly UserDirectoryEntry[]>;
  findUserById(userId: string): Promise<User | null>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserByEmployeeId(employeeId: string): Promise<User | null>;
  countActiveOwners(): Promise<number>;
  saveUser(user: User, tx?: TransactionScope): Promise<void>;
  deleteUser(userId: string, tx?: TransactionScope): Promise<void>;

  createSession(session: UserSession, tx?: TransactionScope): Promise<void>;
  findSessionById(sessionId: string): Promise<UserSession | null>;
  findSessionWithUserById(
    sessionId: string,
  ): Promise<{ readonly session: UserSession; readonly user: User } | null>;
  listSessionsForUser(userId: string, includeRevoked?: boolean): Promise<readonly UserSession[]>;
  updateSession(session: UserSession, tx?: TransactionScope): Promise<void>;
  touchSessionActivity(
    sessionId: string,
    lastSeenAt: Date,
    ipAddress: string | null,
    expiresAt?: Date,
  ): Promise<void>;
  setSessionClosingGrace(sessionId: string, graceExpiresAt: Date): Promise<void>;
  revokeSessionById(sessionId: string, revokedAt: Date, tx?: TransactionScope): Promise<void>;
  revokeUserSessions(userId: string, revokedAt: Date, tx?: TransactionScope): Promise<void>;
  revokeOtherUserSessions(
    userId: string,
    keepSessionId: string,
    revokedAt: Date,
    tx?: TransactionScope,
  ): Promise<number>;

  createInviteToken(invite: InviteToken, tx?: TransactionScope): Promise<void>;
  findInviteByTokenHash(tokenHash: string): Promise<InviteToken | null>;
  listInvitesForEmployee(employeeId: string): Promise<readonly InviteToken[]>;
  saveInviteToken(invite: InviteToken, tx?: TransactionScope): Promise<void>;

  createPasswordResetToken(token: PasswordResetToken, tx?: TransactionScope): Promise<void>;
  findPasswordResetByHash(tokenHash: string): Promise<PasswordResetToken | null>;
  savePasswordResetToken(token: PasswordResetToken, tx?: TransactionScope): Promise<void>;

  createLoginAttempt(attempt: LoginAttempt, tx?: TransactionScope): Promise<void>;
  listLoginAttempts(
    filter: LoginAttemptFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<LoginAttempt>>;

  findMfaByUserId(userId: string): Promise<MfaConfiguration | null>;
  saveMfaConfiguration(config: MfaConfiguration, tx?: TransactionScope): Promise<void>;
  listRecoveryCodes(userId: string): Promise<readonly MfaRecoveryCode[]>;
  replaceRecoveryCodes(
    userId: string,
    codes: readonly MfaRecoveryCode[],
    tx?: TransactionScope,
  ): Promise<void>;
  markRecoveryCodeUsed(codeId: string, usedAt: Date, tx?: TransactionScope): Promise<void>;
}
