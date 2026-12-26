import { z } from 'zod';
import { LocalDateSchema, UuidSchema } from './common';

export const AttendanceStatusSchema = z.enum([
  'PRESENT',
  'LATE',
  'HALF_DAY',
  'ABSENT',
  'ON_LEAVE',
  'HOLIDAY',
  'WEEKLY_OFF',
  'MISSED_PUNCH',
]);

export const AttendanceStatusInputSchema = z
  .enum([
    'PRESENT',
    'LATE',
    'HALF_DAY',
    'ABSENT',
    'ON_LEAVE',
    'LEAVE',
    'HOLIDAY',
    'WEEKLY_OFF',
    'MISSED_PUNCH',
  ])
  .transform((value): z.infer<typeof AttendanceStatusSchema> =>
    value === 'LEAVE' ? 'ON_LEAVE' : value,
  );

export const PunchTypeSchema = z.enum(['CHECK_IN', 'BREAK_START', 'BREAK_END', 'CHECK_OUT']);
export const PunchSourceSchema = z.enum([
  'WEB',
  'MOBILE_WEB',
  'QR',
  'BULK_MARK',
  'KIOSK_IMPORT',
  'ADMIN_OVERRIDE',
  'REGULARIZATION',
]);
export const ApprovalStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

export const RecordPunchSchema = z.object({
  punchType: PunchTypeSchema,
  source: z.enum(['WEB', 'MOBILE_WEB', 'QR']).default('WEB'),
  idempotencyKey: z.string().trim().max(128).optional(),
  clientMetadata: z
    .object({
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      note: z.string().trim().max(240).optional(),
    })
    .optional(),
});
export type RecordPunchRequest = z.infer<typeof RecordPunchSchema>;

export const AttendanceQuerySchema = z.object({
  employeeId: UuidSchema.optional(),
  fromDate: LocalDateSchema.optional(),
  toDate: LocalDateSchema.optional(),
  status: AttendanceStatusInputSchema.optional(),
});

export const MonthlyCalendarQuerySchema = z.object({
  employeeId: UuidSchema.optional(),
  year: z.coerce.number().int().min(2020).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

export const ManualAttendanceSchema = z.object({
  employeeId: UuidSchema,
  attendanceDate: LocalDateSchema,
  status: AttendanceStatusInputSchema,
  shiftId: UuidSchema.optional(),
  firstCheckInUtc: z.string().datetime().nullable().optional(),
  lastCheckOutUtc: z.string().datetime().nullable().optional(),
  workedMinutes: z.number().int().min(0).max(1440).optional(),
  breakMinutes: z.number().int().min(0).max(480).optional(),
  lateMinutes: z.number().int().min(0).max(720).optional(),
  overtimeMinutes: z.number().int().min(0).max(960).optional(),
  notes: z.string().trim().max(500).optional(),
});
export type ManualAttendanceRequest = z.infer<typeof ManualAttendanceSchema>;

export const BulkAttendanceEntrySchema = z.object({
  employeeId: UuidSchema,
  status: AttendanceStatusInputSchema.optional(),
  workedMinutes: z.number().int().min(0).max(1440).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const BulkAttendanceSchema = z.object({
  attendanceDate: LocalDateSchema,
  status: AttendanceStatusInputSchema,
  entries: z.array(BulkAttendanceEntrySchema).min(1).max(200),
  overwriteExisting: z.boolean().default(false),
  notes: z.string().trim().max(500).optional(),
});
export type BulkAttendanceRequest = z.infer<typeof BulkAttendanceSchema>;

export const GenerateQrTokenSchema = z.object({
  branchId: UuidSchema.optional(),
  punchType: z.enum(['CHECK_IN', 'CHECK_OUT']).optional(),
  ttlSeconds: z.number().int().min(30).max(900).default(180),
});
export type GenerateQrTokenRequest = z.infer<typeof GenerateQrTokenSchema>;

export const QrPunchSchema = z.object({
  token: z.string().trim().min(16).max(2048),
  punchType: z.enum(['CHECK_IN', 'CHECK_OUT']).optional(),
  idempotencyKey: z.string().trim().max(128).optional(),
});
export type QrPunchRequest = z.infer<typeof QrPunchSchema>;

export const CreateRegularizationSchema = z.object({
  attendanceDate: LocalDateSchema,
  requestedCheckInUtc: z.string().datetime().optional(),
  requestedCheckOutUtc: z.string().datetime().optional(),
  reason: z.string().trim().min(5).max(500),
});
export type CreateRegularizationRequest = z.infer<typeof CreateRegularizationSchema>;

export const RegularizationQuerySchema = z.object({
  employeeId: UuidSchema.optional(),
  status: ApprovalStatusSchema.optional(),
});

export const RegularizationDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewComment: z.string().trim().max(500).optional(),
  expectedVersion: z.number().int().min(1),
});
export type RegularizationDecisionRequest = z.infer<typeof RegularizationDecisionSchema>;

export const AdminOverrideAttendanceSchema = z.object({
  status: AttendanceStatusInputSchema,
  firstCheckInUtc: z.string().datetime().nullable().optional(),
  lastCheckOutUtc: z.string().datetime().nullable().optional(),
  workedMinutes: z.number().int().min(0).max(1440).optional(),
  notes: z.string().trim().min(5).max(500),
  expectedVersion: z.number().int().min(1),
});
export type AdminOverrideAttendanceRequest = z.infer<typeof AdminOverrideAttendanceSchema>;

export interface AttendanceRecordDto {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeCode?: string;
  attendanceDate: string;
  shiftId: string;
  status: z.infer<typeof AttendanceStatusSchema>;
  firstCheckInUtc: string | null;
  lastCheckOutUtc: string | null;
  workedMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  overtimeMinutes: number;
  isRegularized: boolean;
  source?: z.infer<typeof PunchSourceSchema>;
  notes: string | null;
  version: number;
}

export interface AttendanceRegularizationDto {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeCode?: string;
  attendanceDate: string;
  requestedCheckInUtc: string | null;
  requestedCheckOutUtc: string | null;
  reason: string;
  status: z.infer<typeof ApprovalStatusSchema>;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewComment: string | null;
  version: number;
  createdAt: string;
}

export interface QrTokenDto {
  token: string;
  branchId: string | null;
  punchType: 'CHECK_IN' | 'CHECK_OUT' | null;
  issuedAtUtc: string;
  expiresAtUtc: string;
  ttlSeconds: number;
}

export type CalendarDayStatus = z.infer<typeof AttendanceStatusSchema> | 'UNMARKED';

export interface CalendarDayDto {
  date: string;
  dayOfMonth: number;
  dayOfWeek: number;
  isWeeklyOff: boolean;
  isHoliday: boolean;
  holidayName: string | null;
  status: CalendarDayStatus;
  workedMinutes: number;
  lateMinutes: number;
  overtimeMinutes: number;
  firstCheckInUtc: string | null;
  lastCheckOutUtc: string | null;
  isRegularized: boolean;
  source: z.infer<typeof PunchSourceSchema> | null;
  recordId: string | null;
}

export interface MonthlyAttendanceCalendarDto {
  year: number;
  month: number;
  timezone: string;
  employeeId: string;
  employeeName: string;
  summary: {
    present: number;
    late: number;
    halfDay: number;
    absent: number;
    onLeave: number;
    holiday: number;
    weeklyOff: number;
    missedPunch: number;
    totalWorkedMinutes: number;
    totalOvertimeMinutes: number;
    totalLateMinutes: number;
  };
  days: CalendarDayDto[];
}

export interface BulkAttendanceResultDto {
  attendanceDate: string;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  records: AttendanceRecordDto[];
}
