import { z } from 'zod';
import { LocalDateSchema, UuidSchema } from './common';

export const NotificationChannelSchema = z.enum(['IN_APP', 'EMAIL']);
export const NotificationStatusSchema = z.enum(['PENDING', 'SENT', 'FAILED']);

export const AuditModuleSchema = z.enum([
  'AUTH',
  'ORGANISATION',
  'USERS',
  'EMPLOYEES',
  'ATTENDANCE',
  'LEAVES',
  'PAYROLL',
  'PAYMENTS',
  'REPORTS',
  'SECURITY',
]);
export type AuditModule = z.infer<typeof AuditModuleSchema>;

export const ActivityLogQuerySchema = z.object({
  module: AuditModuleSchema.optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(80).optional(),
  actorUserId: UuidSchema.optional(),
  fromDate: LocalDateSchema.optional(),
  toDate: LocalDateSchema.optional(),
  search: z.string().trim().max(120).optional(),
});
export type ActivityLogQuery = z.infer<typeof ActivityLogQuerySchema>;

export interface ActivityLogDto {
  id: string;
  module: AuditModule;
  actorUserId: string | null;
  actorName: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  ipAddress: string | null;
  requestId: string;
  occurredAt: string;
}

export const NotificationQuerySchema = z.object({
  unreadOnly: z.coerce.boolean().default(false),
  templateKey: z.string().trim().max(80).optional(),
});

export const PublishAnnouncementSchema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(5).max(2000),
  sendEmail: z.boolean().default(false),
});
export type PublishAnnouncementRequest = z.infer<typeof PublishAnnouncementSchema>;

export const SendAttendanceRemindersSchema = z.object({
  attendanceDate: LocalDateSchema.optional(),
  employeeIds: z.array(UuidSchema).max(200).optional(),
  message: z.string().trim().max(500).optional(),
});
export type SendAttendanceRemindersRequest = z.infer<typeof SendAttendanceRemindersSchema>;

export interface NotificationDto {
  id: string;
  recipientUserId: string | null;
  channel: z.infer<typeof NotificationChannelSchema>;
  templateKey: string;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
  status: z.infer<typeof NotificationStatusSchema>;
  readAt: string | null;
  sentAt?: string | null;
  createdAt: string;
}

export interface NotificationFeedDto {
  unreadCount: number;
  items: NotificationDto[];
}
