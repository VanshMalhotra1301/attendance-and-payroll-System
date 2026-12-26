import { z } from 'zod';
import { UuidSchema } from './common';
import { ALL_PERMISSIONS, type PermissionCapability } from '@shared/security/permissions';

export const OrgRoleSchema = z.enum([
  'OWNER',
  'ADMIN',
  'HR_MANAGER',
  'ACCOUNTS_MANAGER',
  'EMPLOYEE',
]);
export const UserStatusSchema = z.enum(['ACTIVE', 'SUSPENDED']);

const PermissionEnumSchema = z.enum(ALL_PERMISSIONS);

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
  password: z.string().min(8).max(128),
  rememberMe: z.boolean().optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const MfaVerifyLoginRequestSchema = z.object({
  mfaChallengeToken: z.string().trim().min(16).max(1024),
  code: z.string().trim().min(6).max(32),
});
export type MfaVerifyLoginRequest = z.infer<typeof MfaVerifyLoginRequestSchema>;

export const BootstrapOwnerRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
  password: z.string().min(10).max(128),
  setupSecret: z.string().trim().max(256).optional(),
});
export type BootstrapOwnerRequest = z.infer<typeof BootstrapOwnerRequestSchema>;

export const AcceptInviteRequestSchema = z.object({
  token: z.string().trim().min(16).max(256),
  fullName: z.string().trim().min(2).max(160),
  password: z.string().min(10).max(128),
});
export type AcceptInviteRequest = z.infer<typeof AcceptInviteRequestSchema>;

export const RequestPasswordResetSchema = z.object({
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
});
export type RequestPasswordResetInput = z.infer<typeof RequestPasswordResetSchema>;

export const ConfirmPasswordResetSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(10).max(128),
});
export type ConfirmPasswordResetInput = z.infer<typeof ConfirmPasswordResetSchema>;

export const ChangeOwnPasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(10).max(128),
    confirmPassword: z.string().min(10).max(128),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'New password and confirmation do not match.',
    path: ['confirmPassword'],
  });
export type ChangeOwnPasswordRequest = z.infer<typeof ChangeOwnPasswordSchema>;

export const UpdateOwnProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  profileImageUrl: z.string().trim().max(2_000_000).nullable().optional(),
  profileImageFileName: z.string().trim().max(140).optional(),
});
export type UpdateOwnProfileRequest = z.infer<typeof UpdateOwnProfileSchema>;

export const MfaConfirmSetupSchema = z.object({
  code: z.string().trim().min(6).max(12),
});
export type MfaConfirmSetupRequest = z.infer<typeof MfaConfirmSetupSchema>;

export const MfaDisableSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  code: z.string().trim().min(6).max(32).optional(),
});
export type MfaDisableRequest = z.infer<typeof MfaDisableSchema>;

export const MfaRegenerateRecoverySchema = z.object({
  currentPassword: z.string().min(1).max(128),
});
export type MfaRegenerateRecoveryRequest = z.infer<typeof MfaRegenerateRecoverySchema>;

export const CreateStaffUserSchema = z
  .object({
    email: z.string().trim().email().transform((v) => v.toLowerCase()),
    fullName: z.string().trim().min(2).max(160),
    role: OrgRoleSchema,
    password: z.string().min(10).max(128).optional(),
    generateTemporaryPassword: z.boolean().optional(),
    requirePasswordChange: z.boolean().optional(),
    status: UserStatusSchema.optional(),
    employeeId: UuidSchema.nullable().optional(),
    grantedPermissions: z.array(PermissionEnumSchema).default([]),
    revokedPermissions: z.array(PermissionEnumSchema).default([]),
    sendNotificationEmail: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.generateTemporaryPassword) || Boolean(d.password), {
    message: 'Provide an initial password or select Generate Temporary Password.',
    path: ['password'],
  });
export type CreateStaffUserRequest = z.infer<typeof CreateStaffUserSchema>;

export const UpdateUserRolePermissionsSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  email: z
    .string()
    .trim()
    .email()
    .transform((v) => v.toLowerCase())
    .optional(),
  role: OrgRoleSchema.optional(),
  status: UserStatusSchema.optional(),
  employeeId: UuidSchema.nullable().optional(),
  grantedPermissions: z.array(PermissionEnumSchema).optional(),
  revokedPermissions: z.array(PermissionEnumSchema).optional(),
  mustChangePassword: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
});
export type UpdateUserRolePermissionsRequest = z.infer<typeof UpdateUserRolePermissionsSchema>;

export const AdminResetPasswordSchema = z
  .object({
    mode: z.enum(['GENERATE_TEMP', 'SET_PASSWORD']).default('GENERATE_TEMP'),
    newPassword: z.string().min(10).max(128).optional(),
    requirePasswordChange: z.boolean().default(true),
    revokeSessions: z.boolean().default(true),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((d) => d.mode === 'GENERATE_TEMP' || Boolean(d.newPassword), {
    message: 'New password is required when mode is SET_PASSWORD.',
    path: ['newPassword'],
  });
export type AdminResetPasswordRequest = z.infer<typeof AdminResetPasswordSchema>;

export const RevokeUserSessionsSchema = z.object({
  sessionId: UuidSchema.optional(),
  reason: z.string().trim().max(300).optional(),
});
export type RevokeUserSessionsRequest = z.infer<typeof RevokeUserSessionsSchema>;

export const AuthActivityQuerySchema = z.object({
  userId: UuidSchema.optional(),
  outcome: z.string().trim().max(40).optional(),
  action: z.string().trim().max(80).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export interface ActorSessionDto {
  userId: string;
  email: string;
  fullName: string;
  profileImageUrl?: string | null;
  role: z.infer<typeof OrgRoleSchema>;
  permissions: PermissionCapability[];
  employeeId: string | null;
  organisationName: string;
  timezone: string;
  currency: string;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  lastLoginAt?: string | null;
}

export interface UserSessionDto {
  id: string;
  deviceLabel: string;
  browserName: string;
  ipAddress: string | null;
  rememberMe: boolean;
  isCurrent: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface LoginAttemptDto {
  id: string;
  email: string;
  userId: string | null;
  outcome: string;
  failureReason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  occurredAt: string;
}

export interface MfaStatusDto {
  isEnabled: boolean;
  enabledAt: string | null;
  remainingRecoveryCodesCount: number;
  recommendedForRole: boolean;
}

export interface UserAccountProfileDto {
  userId: string;
  email: string;
  fullName: string;
  profileImageUrl: string | null;
  role: z.infer<typeof OrgRoleSchema>;
  status: z.infer<typeof UserStatusSchema>;
  mustChangePassword: boolean;
  passwordChangedAt: string | null;
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  employeeCode: string | null;
  departmentName: string | null;
  designationTitle: string | null;
  joiningDate: string | null;
  phone: string | null;
  permissions: PermissionCapability[];
}

export interface UserRoleSummaryDto {
  id: string;
  email: string;
  fullName: string;
  profileImageUrl: string | null;
  role: z.infer<typeof OrgRoleSchema>;
  status: z.infer<typeof UserStatusSchema>;
  mustChangePassword: boolean;
  isLocked: boolean;
  lockedUntil: string | null;
  failedLoginCount: number;
  mfaEnabled: boolean;
  employeeId: string | null;
  employeeCode: string | null;
  employeeName: string | null;
  phone: string | null;
  grantedPermissions: PermissionCapability[];
  revokedPermissions: PermissionCapability[];
  effectivePermissions: PermissionCapability[];
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserAccountDetailDto extends UserRoleSummaryDto {
  activeSessions: UserSessionDto[];
  recentLoginAttempts: LoginAttemptDto[];
}

export interface InvitePreviewDto {
  email: string;
  organisationName: string;
  role: z.infer<typeof OrgRoleSchema>;
  employeeName: string | null;
  expiresAt: string;
}
