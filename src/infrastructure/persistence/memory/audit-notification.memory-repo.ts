import type { OrgContext } from '@shared/kernel';
import { buildPaginatedResult, type PaginatedResult, type PaginationParams } from '@shared/persistence';
import type { ActivityLog } from '@modules/audit/domain/activity-log';
import type {
  ActivityLogFilter,
  ActivityLogRepository,
} from '@modules/audit/repository/activity-log.repository';
import type { NotificationOutbox } from '@modules/notification/domain/notification';
import type { NotificationRepository } from '@modules/notification/repository/notification.repository';
import type { InMemoryDatabaseSnapshot } from './memory-store';

export class InMemoryActivityLogRepository implements ActivityLogRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async append(log: ActivityLog): Promise<void> {
    this.store.activityLogs.push(structuredClone(log));
  }

  async list(
    _ctx: OrgContext,
    filter: ActivityLogFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<ActivityLog>> {
    const actionQ = filter.action?.trim().toLowerCase();
    const q = filter.search?.trim().toLowerCase();
    const filtered = this.store.activityLogs
      .filter((row) => (filter.module ? row.module === filter.module : true))
      .filter((row) => (actionQ ? row.action.toLowerCase().includes(actionQ) : true))
      .filter((row) => (filter.entityType ? row.entityType === filter.entityType : true))
      .filter((row) => (filter.actorUserId ? row.actorUserId === filter.actorUserId : true))
      .filter((row) => {
        if (!filter.fromDate) return true;
        return row.occurredAt.toISOString().slice(0, 10) >= filter.fromDate;
      })
      .filter((row) => {
        if (!filter.toDate) return true;
        return row.occurredAt.toISOString().slice(0, 10) <= filter.toDate;
      })
      .filter((row) => {
        if (!q) return true;
        return (
          row.action.toLowerCase().includes(q) ||
          row.entityType.toLowerCase().includes(q) ||
          row.module.toLowerCase().includes(q) ||
          row.actorRole.toLowerCase().includes(q) ||
          (row.entityId ?? '').toLowerCase().includes(q) ||
          row.requestId.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

    const start = (pagination.page - 1) * pagination.pageSize;
    const slice = filtered.slice(start, start + pagination.pageSize).map((item) => structuredClone(item));
    return buildPaginatedResult(slice, filtered.length, pagination.page, pagination.pageSize);
  }
}

export class InMemoryNotificationRepository implements NotificationRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async enqueue(notification: NotificationOutbox): Promise<void> {
    this.store.notifications.set(notification.id, structuredClone(notification));
  }

  async listForUser(
    _ctx: OrgContext,
    userId: string,
    filter?: { readonly unreadOnly?: boolean },
  ): Promise<readonly NotificationOutbox[]> {
    return Array.from(this.store.notifications.values())
      .filter((item) => item.recipientUserId === userId)
      .filter((item) => (filter?.unreadOnly ? item.readAt === null : true))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((item) => structuredClone(item));
  }

  async markRead(
    _ctx: OrgContext,
    notificationId: string,
    userId: string,
    readAt: Date,
  ): Promise<NotificationOutbox | null> {
    const existing = this.store.notifications.get(notificationId);
    if (!existing || existing.recipientUserId !== userId) {
      return null;
    }
    const updated: NotificationOutbox = { ...existing, readAt };
    this.store.notifications.set(notificationId, updated);
    return structuredClone(updated);
  }

  async markAllRead(_ctx: OrgContext, userId: string, readAt: Date): Promise<number> {
    let updatedCount = 0;
    for (const [id, existing] of this.store.notifications.entries()) {
      if (
        existing.recipientUserId === userId &&
        existing.channel === 'IN_APP' &&
        existing.readAt === null
      ) {
        this.store.notifications.set(id, { ...existing, readAt });
        updatedCount++;
      }
    }
    return updatedCount;
  }
}
