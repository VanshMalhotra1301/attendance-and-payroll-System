import type { OrgRole, PermissionCapability } from '@shared/kernel';

export type UserStatus = 'ACTIVE' | 'SUSPENDED';

export interface User {
  readonly id: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly fullName: string;
  readonly profileImageUrl: string | null;
  readonly role: OrgRole;
  readonly employeeId: string | null;
  readonly grantedPermissions: readonly PermissionCapability[];
  readonly revokedPermissions: readonly PermissionCapability[];
  readonly status: UserStatus;
  readonly mustChangePassword: boolean;
  readonly passwordChangedAt: Date | null;
  readonly previousPasswordHashes: readonly string[];
  readonly failedLoginCount: number;
  readonly lockedUntil: Date | null;
  readonly lastFailedLoginAt: Date | null;
  readonly mfaEnabled: boolean;
  readonly sessionVersion: number;
  readonly lastLoginAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface UserSession {
  readonly id: string;
  readonly userId: string;
  readonly tokenFamily: string;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly deviceLabel: string | null;
  readonly browserName: string | null;
  readonly rememberMe: boolean;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly lastSeenAt: Date;
  readonly createdAt: Date;
}

export interface InviteToken {
  readonly id: string;
  readonly userId: string;
  readonly employeeId: string | null;
  readonly role: OrgRole;
  readonly email: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdByUserId: string;
  readonly createdAt: Date;
}

export interface PasswordResetToken {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly createdAt: Date;
}

export type LoginAttemptOutcome =
  | 'SUCCEEDED'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'ACCOUNT_SUSPENDED'
  | 'MFA_REQUIRED'
  | 'MFA_FAILED';

export interface LoginAttempt {
  readonly id: string;
  readonly email: string;
  readonly userId: string | null;
  readonly outcome: LoginAttemptOutcome;
  readonly failureReason: string | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly occurredAt: Date;
}

export interface MfaConfiguration {
  readonly id: string;
  readonly userId: string;
  readonly encryptedSecret: string;
  readonly pendingSecretEncrypted: string | null;
  readonly isEnabled: boolean;
  readonly enabledAt: Date | null;
  readonly lastVerifiedStep: number | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface MfaRecoveryCode {
  readonly id: string;
  readonly userId: string;
  readonly codeHash: string;
  readonly usedAt: Date | null;
  readonly createdAt: Date;
}
