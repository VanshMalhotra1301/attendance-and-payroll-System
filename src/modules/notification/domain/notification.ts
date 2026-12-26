export type NotificationChannel = 'IN_APP' | 'EMAIL';
export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface NotificationOutbox {
  readonly id: string;
  readonly recipientUserId: string | null;
  readonly recipientEmail: string | null;
  readonly channel: NotificationChannel;
  readonly templateKey: string;
  readonly title: string;
  readonly body: string;
  readonly payloadJson: Record<string, unknown>;
  readonly status: NotificationStatus;
  readonly readAt: Date | null;
  readonly attempts: number;
  readonly sentAt: Date | null;
  readonly createdAt: Date;
}
