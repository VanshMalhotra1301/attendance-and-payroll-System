import type { OrgContext } from '@shared/kernel';
import type { TransactionScope } from '@shared/persistence';
import type { NotificationOutbox } from '../domain/notification';

export interface NotificationRepository {
  enqueue(notification: NotificationOutbox, tx?: TransactionScope): Promise<void>;
  listForUser(
    ctx: OrgContext,
    userId: string,
    filter?: { readonly unreadOnly?: boolean },
  ): Promise<readonly NotificationOutbox[]>;
  markRead(
    ctx: OrgContext,
    notificationId: string,
    userId: string,
    readAt: Date,
  ): Promise<NotificationOutbox | null>;
  markAllRead(ctx: OrgContext, userId: string, readAt: Date): Promise<number>;
}
