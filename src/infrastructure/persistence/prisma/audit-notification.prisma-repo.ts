import type {
  ActivityLog as PrismaActivityLog,
  NotificationOutbox as PrismaNotificationOutbox,
  Prisma,
} from '@prisma/client';
import type { OrgContext, OrgRole } from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type TransactionScope,
} from '@shared/persistence';
import type { ActivityLog } from '@modules/audit/domain/activity-log';
import type {
  ActivityLogFilter,
  ActivityLogRepository,
} from '@modules/audit/repository/activity-log.repository';
import type { NotificationOutbox } from '@modules/notification/domain/notification';
import type { NotificationRepository } from '@modules/notification/repository/notification.repository';
import { fetchPaginatedRows, toJsonSafe, toNullableJsonSafe } from './prisma-helpers';
import type { PrismaUnitOfWork } from './prisma-unit-of-work';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapActivityLog(row: PrismaActivityLog): ActivityLog {
  return {
    id: row.id,
    module: row.module as ActivityLog['module'],
    actorUserId: row.actorUserId,
    actorRole: row.actorRole as OrgRole,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    beforeJson: (row.beforeJson as Record<string, unknown> | null) ?? null,
    afterJson: (row.afterJson as Record<string, unknown> | null) ?? null,
    ipAddress: row.ipAddress,
    requestId: row.requestId,
    occurredAt: row.occurredAt,
  };
}

function mapNotification(row: PrismaNotificationOutbox): NotificationOutbox {
  return {
    id: row.id,
    recipientUserId: row.recipientUserId,
    recipientEmail: row.recipientEmail,
    channel: row.channel,
    templateKey: row.templateKey,
    title: row.title,
    body: row.body,
    payloadJson: (row.payloadJson as Record<string, unknown>) ?? {},
    status: row.status,
    readAt: row.readAt,
    attempts: row.attempts,
    sentAt: row.sentAt,
    createdAt: row.createdAt,
  };
}

export class PrismaActivityLogRepository implements ActivityLogRepository {
  constructor(private readonly uow: PrismaUnitOfWork) {}

  async append(log: ActivityLog, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.activityLog.create({
      data: {
        id: log.id,
        module: log.module,
        actorUserId: log.actorUserId,
        actorRole: log.actorRole,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        beforeJson: toNullableJsonSafe(log.beforeJson),
        afterJson: toNullableJsonSafe(log.afterJson),
        ipAddress: log.ipAddress,
        requestId: log.requestId,
        occurredAt: log.occurredAt,
      },
    });
  }

  async list(
    _ctx: OrgContext,
    filter: ActivityLogFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<ActivityLog>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.ActivityLogWhereInput = {};

    if (filter.module) where.module = filter.module;
    if (filter.action?.trim()) {
      where.action = { contains: filter.action.trim(), mode: 'insensitive' };
    }
    if (filter.entityType) where.entityType = filter.entityType;
    if (filter.actorUserId) where.actorUserId = filter.actorUserId;
    if (filter.fromDate || filter.toDate) {
      where.occurredAt = {
        ...(filter.fromDate ? { gte: new Date(`${filter.fromDate}T00:00:00.000Z`) } : {}),
        ...(filter.toDate ? { lte: new Date(`${filter.toDate}T23:59:59.999Z`) } : {}),
      };
    }
    if (filter.search?.trim()) {
      const q = filter.search.trim();
      const orClauses: Prisma.ActivityLogWhereInput[] = [
        { action: { contains: q, mode: 'insensitive' } },
        { entityType: { contains: q, mode: 'insensitive' } },
        { module: { contains: q, mode: 'insensitive' } },
        { actorRole: { contains: q, mode: 'insensitive' } },
        { requestId: { contains: q, mode: 'insensitive' } },
      ];
      if (UUID_REGEX.test(q)) {
        orClauses.push({ entityId: q });
      }
      where.OR = orClauses;
    }

    const { rows, total } = await fetchPaginatedRows(
      pagination,
      (skip, take) =>
        db.activityLog.findMany({
          where,
          orderBy: { occurredAt: 'desc' },
          skip,
          take,
        }),
      () => db.activityLog.count({ where }),
    );

    return buildPaginatedResult(rows.map(mapActivityLog), total, pagination.page, pagination.pageSize);
  }
}

export class PrismaNotificationRepository implements NotificationRepository {
  constructor(private readonly uow: PrismaUnitOfWork) {}

  async enqueue(notification: NotificationOutbox, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.notificationOutbox.create({
      data: {
        id: notification.id,
        recipientUserId: notification.recipientUserId,
        recipientEmail: notification.recipientEmail,
        channel: notification.channel,
        templateKey: notification.templateKey,
        title: notification.title,
        body: notification.body,
        payloadJson: toJsonSafe(notification.payloadJson),
        status: notification.status,
        readAt: notification.readAt,
        attempts: notification.attempts,
        sentAt: notification.sentAt,
        createdAt: notification.createdAt,
      },
    });
  }

  async listForUser(
    _ctx: OrgContext,
    userId: string,
    filter?: { readonly unreadOnly?: boolean },
  ): Promise<readonly NotificationOutbox[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.notificationOutbox.findMany({
      where: {
        recipientUserId: userId,
        ...(filter?.unreadOnly ? { readAt: null } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapNotification);
  }

  async markRead(
    _ctx: OrgContext,
    notificationId: string,
    userId: string,
    readAt: Date,
  ): Promise<NotificationOutbox | null> {
    const db = this.uow.resolveExecutor();
    const existing = await db.notificationOutbox.findUnique({ where: { id: notificationId } });
    if (!existing || existing.recipientUserId !== userId) {
      return null;
    }
    const updated = await db.notificationOutbox.update({
      where: { id: notificationId },
      data: { readAt },
    });
    return mapNotification(updated);
  }

  async markAllRead(_ctx: OrgContext, userId: string, readAt: Date): Promise<number> {
    const db = this.uow.resolveExecutor();
    const res = await db.notificationOutbox.updateMany({
      where: {
        recipientUserId: userId,
        channel: 'IN_APP',
        readAt: null,
      },
      data: { readAt },
    });
    return res.count;
  }
}
