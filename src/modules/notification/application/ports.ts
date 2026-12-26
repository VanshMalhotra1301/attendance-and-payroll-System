import type { OrgContext } from '@shared/kernel';
import type { TransactionScope } from '@shared/persistence';
import type { NotificationOutbox } from '../domain/notification';

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly textBody: string;
  readonly templateKey: string;
  readonly metadata?: Record<string, unknown>;
}

export interface EmailDeliveryReceipt {
  readonly providerName: string;
  readonly providerMessageId: string;
  readonly sentAt: Date;
}

export interface EmailProviderPort {
  sendEmail(message: EmailMessage): Promise<EmailDeliveryReceipt>;
}

export interface InAppDeliveryReceipt {
  readonly providerName: string;
  readonly providerMessageId: string;
  readonly deliveredAt: Date;
}

export interface InAppNotificationProviderPort {
  deliverInApp(notification: NotificationOutbox): Promise<InAppDeliveryReceipt>;
}

export interface NotificationDispatcherPort {
  notifySalaryPayment(
    ctx: OrgContext,
    input: {
      readonly employeeId: string;
      readonly amountFormatted: string;
      readonly paymentMethod: string;
      readonly referenceNumber: string | null;
      readonly settlementStatus: 'PENDING' | 'PARTIAL' | 'PAID';
      readonly payrollRunId: string;
    },
    tx?: TransactionScope,
  ): Promise<void>;

  notifyPayslipPublished(
    ctx: OrgContext,
    input: {
      readonly employeeId: string;
      readonly payslipNumber: string;
      readonly periodLabel: string;
      readonly netPayFormatted: string;
      readonly payrollRunId: string;
    },
    tx?: TransactionScope,
  ): Promise<void>;

  notifyLeaveDecision(
    ctx: OrgContext,
    input: {
      readonly employeeId: string;
      readonly leaveTypeName: string;
      readonly startDate: string;
      readonly endDate: string;
      readonly decision: 'APPROVED' | 'REJECTED';
      readonly reviewComment: string | null;
      readonly leaveRequestId: string;
    },
    tx?: TransactionScope,
  ): Promise<void>;

  notifyRegularizationDecision(
    ctx: OrgContext,
    input: {
      readonly employeeId: string;
      readonly attendanceDate: string;
      readonly decision: 'APPROVED' | 'REJECTED';
      readonly reviewComment: string | null;
      readonly regularizationId: string;
    },
    tx?: TransactionScope,
  ): Promise<void>;
}
