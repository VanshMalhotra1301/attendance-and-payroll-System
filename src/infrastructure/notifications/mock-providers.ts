import type { Clock, IdGenerator } from '@shared/kernel';
import type {
  EmailDeliveryReceipt,
  EmailMessage,
  EmailProviderPort,
  InAppDeliveryReceipt,
  InAppNotificationProviderPort,
} from '@modules/notification/application/ports';
import type { NotificationOutbox } from '@modules/notification/domain/notification';

export interface RecordedEmailDelivery extends EmailMessage {
  readonly providerMessageId: string;
  readonly sentAt: Date;
}

export class MockEmailProvider implements EmailProviderPort {
  public readonly sentEmails: RecordedEmailDelivery[] = [];

  constructor(
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async sendEmail(message: EmailMessage): Promise<EmailDeliveryReceipt> {
    const sentAt = this.clock.now();
    const providerMessageId = `mock_email_${this.ids.nextId().slice(0, 8)}`;
    this.sentEmails.push({
      ...message,
      providerMessageId,
      sentAt,
    });
    return {
      providerName: 'mock-smtp-outbox',
      providerMessageId,
      sentAt,
    };
  }
}

export class MockInAppNotificationProvider implements InAppNotificationProviderPort {
  public readonly deliveredIds: string[] = [];

  constructor(private readonly clock: Clock) {}

  async deliverInApp(notification: NotificationOutbox): Promise<InAppDeliveryReceipt> {
    this.deliveredIds.push(notification.id);
    return {
      providerName: 'mock-in-app-center',
      providerMessageId: `mock_inapp_${notification.id.slice(0, 8)}`,
      deliveredAt: this.clock.now(),
    };
  }
}
