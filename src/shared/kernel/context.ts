import type { OrgRole, PermissionCapability } from '@shared/security/permissions';

export type { OrgRole, PermissionCapability };

/**
 * Strongly-typed backend execution context for Bhawani Auto Parts.
 * Every service and repository receives a verified ActorContext derived from the server session.
 */
export interface OrgContext {
  readonly actorUserId: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: OrgRole;
  readonly permissions: readonly PermissionCapability[];
  readonly employeeId: string | null;
  readonly orgTimezone: string;
  readonly orgCurrency: string;
  readonly requestId: string;
  readonly ipAddress?: string | null;
}

export type ActorContext = OrgContext;
