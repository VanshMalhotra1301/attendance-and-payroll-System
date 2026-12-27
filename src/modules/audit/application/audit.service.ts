import {
  AppError,
  authorizePermission,
  type Clock,
  type IdGenerator,
  type OrgContext,
} from '@shared/kernel';
import type { ActivityLogDto } from '@shared/contracts';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import { redactSensitiveData } from '@shared/security/error-sanitizer';
import type { IdentityRepository } from '@modules/identity/repository/identity.repository';
import type { ActivityLog, AuditModule, RecordActivityInput } from '../domain/activity-log';
import type { ActivityLogFilter, ActivityLogRepository } from '../repository/activity-log.repository';

export interface AuditRecorder {
  record(
    ctx: {
      readonly actorUserId: string | null;
      readonly role: string;
      readonly requestId: string;
      readonly ipAddress?: string | null;
    },
    input: RecordActivityInput,
    tx?: TransactionScope,
  ): Promise<void>;
  listLogs(
    ctx: OrgContext,
    filter: ActivityLogFilter,
    pagination: PaginationParams,
    options?: { readonly skipActorNames?: boolean },
  ): Promise<PaginatedResult<ActivityLogDto>>;
}

export function inferAuditModule(action: string, entityType: string): AuditModule {
  const act = action.toUpperCase();
  const ent = entityType.toUpperCase();
  if (act.includes('SALARY_PAYMENT') || ent.includes('SALARYPAYMENT')) return 'PAYMENTS';
  if (act.includes('SALARY_PACKAGE') || act.includes('PAYROLL') || act.includes('ADVANCE') || ent.includes('PAYROLL') || ent.includes('PAYSLIP') || ent.includes('ADVANCE')) {
    return 'PAYROLL';
  }
  if (act.includes('LEAVE') || ent.includes('LEAVE')) return 'LEAVES';
  if (act.includes('ATTENDANCE') || act.includes('PUNCH') || act.includes('REGULARIZATION') || act.includes('QR') || ent.includes('ATTENDANCE')) {
    return 'ATTENDANCE';
  }
  if (act.includes('EMPLOYEE') || ent.includes('EMPLOYEE')) return 'EMPLOYEES';
  if (act.includes('USER_ROLE') || act.includes('USER_PERMISSIONS') || act.includes('USER_CREATED') || act.includes('USER_STATUS')) {
    return 'USERS';
  }
  if (act.includes('PASSWORD') || act.includes('INVITE') || act.includes('LOGIN') || act.includes('LOGOUT')) {
    return 'AUTH';
  }
  if (act.includes('REPORT') || act.includes('BACKUP') || act.includes('EXPORT')) return 'REPORTS';
  if (act.includes('RATE_LIMIT') || act.includes('SECURITY') || act.includes('FORBIDDEN')) return 'SECURITY';
  if (
    act.includes('ORGANISATION') ||
    act.includes('COMPANY') ||
    act.includes('BRANCH') ||
    act.includes('DEPARTMENT') ||
    act.includes('DESIGNATION') ||
    act.includes('SHIFT') ||
    act.includes('HOLIDAY')
  ) {
    return 'ORGANISATION';
  }
  return 'ORGANISATION';
}

function scrubJsonRecord(input: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!input) return null;
  const scrubbed = redactSensitiveData(input);
  return typeof scrubbed === 'object' && scrubbed !== null
    ? (scrubbed as Record<string, unknown>)
    : null;
}

export class AuditService implements AuditRecorder {
  constructor(
    private readonly repo: ActivityLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly identityRepo?: IdentityRepository,
  ) {}

  async record(
    ctx: {
      readonly actorUserId: string | null;
      readonly role: string;
      readonly requestId: string;
      readonly ipAddress?: string | null;
    },
    input: RecordActivityInput,
    tx?: TransactionScope,
  ): Promise<void> {
    const entry: ActivityLog = {
      id: this.ids.nextId(),
      module: input.module ?? inferAuditModule(input.action, input.entityType),
      actorUserId: ctx.actorUserId,
      actorRole: ctx.role,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeJson: scrubJsonRecord(input.beforeJson),
      afterJson: scrubJsonRecord(input.afterJson),
      ipAddress: input.ipAddress ?? null,
      requestId: ctx.requestId,
      occurredAt: this.clock.now(),
    };
    await this.repo.append(entry, tx);
  }

  async listLogs(
    ctx: OrgContext,
    filter: ActivityLogFilter,
    pagination: PaginationParams,
    options?: { readonly skipActorNames?: boolean },
  ): Promise<PaginatedResult<ActivityLogDto>> {
    authorizePermission(ctx, 'audit:read', 'Only authorised administrators may view system audit logs.');
    if (filter.fromDate && filter.toDate && filter.fromDate > filter.toDate) {
      throw new AppError('VALIDATION_ERROR', 'Audit log fromDate cannot exceed toDate.');
    }

    const shouldLoadActors = Boolean(this.identityRepo) && !options?.skipActorNames;
    const [page, users] = await Promise.all([
      this.repo.list(ctx, filter, pagination),
      shouldLoadActors ? this.identityRepo!.listUserDirectory() : Promise.resolve([]),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u.fullName]));

    return {
      ...page,
      items: page.items.map((row) => ({
        id: row.id,
        module: row.module,
        actorUserId: row.actorUserId,
        actorName: row.actorUserId ? (userMap.get(row.actorUserId) ?? null) : null,
        actorRole: row.actorRole,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        beforeJson: row.beforeJson,
        afterJson: row.afterJson,
        ipAddress: row.ipAddress,
        requestId: row.requestId,
        occurredAt: row.occurredAt.toISOString(),
      })),
    };
  }
}
