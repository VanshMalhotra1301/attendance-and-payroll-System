import type { LocalDateString, OrgContext } from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import type { ActivityLog, AuditModule } from '../domain/activity-log';

export interface ActivityLogFilter {
  readonly module?: AuditModule;
  readonly action?: string;
  readonly entityType?: string;
  readonly actorUserId?: string;
  readonly fromDate?: LocalDateString;
  readonly toDate?: LocalDateString;
  readonly search?: string;
}

export interface ActivityLogRepository {
  append(log: ActivityLog, tx?: TransactionScope): Promise<void>;
  list(
    ctx: OrgContext,
    filter: ActivityLogFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<ActivityLog>>;
}
