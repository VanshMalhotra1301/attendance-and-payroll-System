export type AuditModule =
  | 'AUTH'
  | 'ORGANISATION'
  | 'USERS'
  | 'EMPLOYEES'
  | 'ATTENDANCE'
  | 'LEAVES'
  | 'PAYROLL'
  | 'PAYMENTS'
  | 'REPORTS'
  | 'SECURITY';

export interface ActivityLog {
  readonly id: string;
  readonly module: AuditModule;
  readonly actorUserId: string | null;
  readonly actorRole: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly beforeJson: Record<string, unknown> | null;
  readonly afterJson: Record<string, unknown> | null;
  readonly ipAddress: string | null;
  readonly requestId: string;
  readonly occurredAt: Date;
}

export interface RecordActivityInput {
  readonly module?: AuditModule;
  readonly action: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly beforeJson?: Record<string, unknown> | null;
  readonly afterJson?: Record<string, unknown> | null;
  readonly ipAddress?: string | null;
}
