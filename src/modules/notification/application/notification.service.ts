import type {
  NotificationDto,
  NotificationFeedDto,
  PublishAnnouncementRequest,
  SendAttendanceRemindersRequest,
} from '@shared/contracts';
import {
  AppError,
  asLocalDate,
  authorizeAnyPermission,
  type Clock,
  type IdGenerator,
  type OrgContext,
} from '@shared/kernel';
import type { TransactionScope, UnitOfWork } from '@shared/persistence';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import { toLocalDateInTimezone } from '@modules/attendance/domain/attendance-evaluator';
import type { AttendanceRepository } from '@modules/attendance/repository/attendance.repository';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type { IdentityRepository } from '@modules/identity/repository/identity.repository';
import type { NotificationOutbox } from '../domain/notification';
import type { NotificationRepository } from '../repository/notification.repository';
import type {
  EmailProviderPort,
  InAppNotificationProviderPort,
  NotificationDispatcherPort,
} from './ports';

export class NotificationService implements NotificationDispatcherPort {
  constructor(
    private readonly notificationRepo: NotificationRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly employeeRepo: EmployeeRepository,
    private readonly attendanceRepo: AttendanceRepository,
    private readonly inAppProvider: InAppNotificationProviderPort,
    private readonly emailProvider: EmailProviderPort,
    private readonly uow: UnitOfWork,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async listMyNotifications(
    ctx: OrgContext,
    filter?: { readonly unreadOnly?: boolean; readonly templateKey?: string },
  ): Promise<NotificationFeedDto> {
    const allForUser = await this.notificationRepo.listForUser(ctx, ctx.actorUserId);
    const inAppAll = allForUser.filter((n) => n.channel === 'IN_APP');
    const unreadCount = inAppAll.filter((n) => n.readAt === null).length;

    const filtered = inAppAll
      .filter((n) => (filter?.unreadOnly ? n.readAt === null : true))
      .filter((n) => (filter?.templateKey ? n.templateKey === filter.templateKey : true));

    return {
      unreadCount,
      items: filtered.map((n) => this.toDto(n)),
    };
  }

  async markRead(ctx: OrgContext, notificationId: string): Promise<NotificationDto> {
    const updated = await this.notificationRepo.markRead(
      ctx,
      notificationId,
      ctx.actorUserId,
      this.clock.now(),
    );
    if (!updated) {
      throw new AppError('NOT_FOUND', 'Notification not found for current user.');
    }
    return this.toDto(updated);
  }

  async markAllRead(ctx: OrgContext): Promise<{ updatedCount: number }> {
    const updatedCount = await this.notificationRepo.markAllRead(
      ctx,
      ctx.actorUserId,
      this.clock.now(),
    );
    return { updatedCount };
  }

  async notifySalaryPayment(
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
  ): Promise<void> {
    const recipient = await this.resolveEmployeeRecipient(ctx, input.employeeId);
    const refPart = input.referenceNumber ? ` (Ref: ${input.referenceNumber})` : '';
    const title =
      input.settlementStatus === 'PAID'
        ? `Salary Paid: ${input.amountFormatted}`
        : `Partial Salary Payment: ${input.amountFormatted}`;
    const body = `Your salary payment of ${input.amountFormatted} via ${input.paymentMethod}${refPart} has been recorded. Settlement status: ${input.settlementStatus}.`;

    await this.dispatchDual(
      {
        recipientUserId: recipient.userId,
        recipientEmail: recipient.email,
        templateKey: 'SALARY_PAYMENT_RECORDED',
        title,
        body,
        payload: {
          payrollRunId: input.payrollRunId,
          settlementStatus: input.settlementStatus,
          referenceNumber: input.referenceNumber,
        },
        sendEmail: true,
      },
      tx,
    );
  }

  async notifyPayslipPublished(
    ctx: OrgContext,
    input: {
      readonly employeeId: string;
      readonly payslipNumber: string;
      readonly periodLabel: string;
      readonly netPayFormatted: string;
      readonly payrollRunId: string;
    },
    tx?: TransactionScope,
  ): Promise<void> {
    const recipient = await this.resolveEmployeeRecipient(ctx, input.employeeId);
    await this.dispatchDual(
      {
        recipientUserId: recipient.userId,
        recipientEmail: recipient.email,
        templateKey: 'PAYSLIP_PUBLISHED',
        title: `Payslip Ready (${input.periodLabel})`,
        body: `Payslip ${input.payslipNumber} for ${input.periodLabel} has been finalized. Net payable: ${input.netPayFormatted}.`,
        payload: {
          payrollRunId: input.payrollRunId,
          payslipNumber: input.payslipNumber,
        },
        sendEmail: true,
      },
      tx,
    );
  }

  async notifyLeaveDecision(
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
  ): Promise<void> {
    const recipient = await this.resolveEmployeeRecipient(ctx, input.employeeId);
    const commentText = input.reviewComment ? ` Note: ${input.reviewComment}` : '';
    const dateRange =
      input.startDate === input.endDate ? input.startDate : `${input.startDate} to ${input.endDate}`;

    await this.dispatchDual(
      {
        recipientUserId: recipient.userId,
        recipientEmail: recipient.email,
        templateKey: 'LEAVE_DECISION',
        title: `Leave ${input.decision === 'APPROVED' ? 'Approved' : 'Rejected'}: ${input.leaveTypeName}`,
        body: `Your ${input.leaveTypeName} request for ${dateRange} was ${input.decision.toLowerCase()}.${commentText}`,
        payload: {
          leaveRequestId: input.leaveRequestId,
          decision: input.decision,
          startDate: input.startDate,
          endDate: input.endDate,
        },
        sendEmail: true,
      },
      tx,
    );
  }

  async notifyRegularizationDecision(
    ctx: OrgContext,
    input: {
      readonly employeeId: string;
      readonly attendanceDate: string;
      readonly decision: 'APPROVED' | 'REJECTED';
      readonly reviewComment: string | null;
      readonly regularizationId: string;
    },
    tx?: TransactionScope,
  ): Promise<void> {
    const recipient = await this.resolveEmployeeRecipient(ctx, input.employeeId);
    await this.dispatchDual(
      {
        recipientUserId: recipient.userId,
        recipientEmail: recipient.email,
        templateKey: 'ATTENDANCE_CORRECTION_DECISION',
        title: `Attendance Correction ${input.decision === 'APPROVED' ? 'Approved' : 'Rejected'}`,
        body: `Your attendance correction for ${input.attendanceDate} was ${input.decision.toLowerCase()}.${input.reviewComment ? ` Note: ${input.reviewComment}` : ''}`,
        payload: {
          regularizationId: input.regularizationId,
          attendanceDate: input.attendanceDate,
          decision: input.decision,
        },
        sendEmail: true,
      },
      tx,
    );
  }

  async sendAttendanceReminders(
    ctx: OrgContext,
    input: SendAttendanceRemindersRequest,
  ): Promise<{ sentCount: number; attendanceDate: string }> {
    authorizeAnyPermission(
      ctx,
      ['attendance:manage', 'org:settings:write'],
      'You do not have permission to send attendance reminders.',
    );

    const targetDate = input.attendanceDate
      ? asLocalDate(input.attendanceDate)
      : toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone);

    const activeEmployees = await this.employeeRepo.listAllActive(ctx);
    const targeted = input.employeeIds?.length
      ? activeEmployees.filter((e) => input.employeeIds!.includes(e.id))
      : activeEmployees;

    let sentCount = 0;
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      for (const emp of targeted) {
        if (!input.employeeIds?.length) {
          const rec = await this.attendanceRepo.findRecordByEmployeeDate(ctx, emp.id, targetDate);
          if (
            rec &&
            (rec.firstCheckInUtc !== null ||
              rec.status === 'ON_LEAVE' ||
              rec.status === 'HOLIDAY' ||
              rec.status === 'WEEKLY_OFF')
          ) {
            continue;
          }
        }
        const recipient = await this.resolveEmployeeRecipient(ctx, emp.id);
        await this.dispatchDual(
          {
            recipientUserId: recipient.userId,
            recipientEmail: recipient.email,
            templateKey: 'ATTENDANCE_REMINDER',
            title: `Attendance Reminder (${targetDate})`,
            body:
              input.message?.trim() ||
              `Friendly reminder to record your check-in / check-out attendance for ${targetDate}.`,
            payload: { attendanceDate: targetDate, employeeId: emp.id },
            sendEmail: true,
          },
          tx,
        );
        sentCount++;
      }

      await this.audit.record(
        ctx,
        {
          module: 'ATTENDANCE',
          action: 'ATTENDANCE_REMINDERS_SENT',
          entityType: 'AttendanceRecord',
          entityId: null,
          afterJson: { attendanceDate: targetDate, sentCount },
        },
        tx,
      );
    });

    return { sentCount, attendanceDate: targetDate };
  }

  async publishAnnouncement(
    ctx: OrgContext,
    input: PublishAnnouncementRequest,
  ): Promise<{ recipientCount: number }> {
    authorizeAnyPermission(
      ctx,
      ['org:settings:write', 'employee:manage'],
      'Only authorised managers may publish announcements.',
    );

    const users = await this.identityRepo.listUsers();
    let recipientCount = 0;

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      for (const user of users) {
        if (user.status !== 'ACTIVE') continue;
        await this.dispatchDual(
          {
            recipientUserId: user.id,
            recipientEmail: user.email,
            templateKey: 'ORGANISATION_ANNOUNCEMENT',
            title: input.title,
            body: input.body,
            payload: { publishedByUserId: ctx.actorUserId },
            sendEmail: input.sendEmail,
          },
          tx,
        );
        recipientCount++;
      }

      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'ANNOUNCEMENT_PUBLISHED',
          entityType: 'OrganisationSettings',
          entityId: null,
          afterJson: { title: input.title, recipientCount, sendEmail: input.sendEmail },
        },
        tx,
      );
    });

    return { recipientCount };
  }

  private async resolveEmployeeRecipient(
    ctx: OrgContext,
    employeeId: string,
  ): Promise<{ userId: string | null; email: string | null }> {
    const [user, emp] = await Promise.all([
      this.identityRepo.findUserByEmployeeId(employeeId),
      this.employeeRepo.findById(ctx, employeeId),
    ]);
    return {
      userId: user?.id ?? null,
      email: user?.email ?? emp?.workEmail ?? null,
    };
  }

  private async dispatchDual(
    params: {
      readonly recipientUserId: string | null;
      readonly recipientEmail: string | null;
      readonly templateKey: string;
      readonly title: string;
      readonly body: string;
      readonly payload: Record<string, unknown>;
      readonly sendEmail: boolean;
    },
    tx?: TransactionScope,
  ): Promise<void> {
    const now = this.clock.now();

    if (params.recipientUserId) {
      const inAppRecord: NotificationOutbox = {
        id: this.ids.nextId(),
        recipientUserId: params.recipientUserId,
        recipientEmail: params.recipientEmail,
        channel: 'IN_APP',
        templateKey: params.templateKey,
        title: params.title,
        body: params.body,
        payloadJson: params.payload,
        status: 'PENDING',
        readAt: null,
        attempts: 1,
        sentAt: null,
        createdAt: now,
      };
      const receipt = await this.inAppProvider.deliverInApp(inAppRecord);
      await this.notificationRepo.enqueue(
        {
          ...inAppRecord,
          status: 'SENT',
          sentAt: receipt.deliveredAt,
        },
        tx,
      );
    }

    if (params.sendEmail && params.recipientEmail) {
      const emailReceipt = await this.emailProvider.sendEmail({
        to: params.recipientEmail,
        subject: params.title,
        textBody: params.body,
        templateKey: params.templateKey,
        metadata: params.payload,
      });
      await this.notificationRepo.enqueue(
        {
          id: this.ids.nextId(),
          recipientUserId: params.recipientUserId,
          recipientEmail: params.recipientEmail,
          channel: 'EMAIL',
          templateKey: params.templateKey,
          title: params.title,
          body: params.body,
          payloadJson: {
            ...params.payload,
            providerMessageId: emailReceipt.providerMessageId,
          },
          status: 'SENT',
          readAt: null,
          attempts: 1,
          sentAt: emailReceipt.sentAt,
          createdAt: now,
        },
        tx,
      );
    }
  }

  private toDto(n: NotificationOutbox): NotificationDto {
    return {
      id: n.id,
      recipientUserId: n.recipientUserId,
      channel: n.channel,
      templateKey: n.templateKey,
      title: n.title,
      body: n.body,
      payload: n.payloadJson,
      status: n.status,
      readAt: n.readAt ? n.readAt.toISOString() : null,
      sentAt: n.sentAt ? n.sentAt.toISOString() : null,
      createdAt: n.createdAt.toISOString(),
    };
  }
}
