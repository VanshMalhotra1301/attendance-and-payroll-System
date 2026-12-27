import type { LocalDateString } from '@shared/kernel';

export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE' | 'HOLIDAY';

export type PunchType = 'CHECK_IN' | 'CHECK_OUT';
export type PunchSource =
  | 'WEB'
  | 'MOBILE_WEB'
  | 'QR'
  | 'BULK_MARK'
  | 'KIOSK_IMPORT'
  | 'ADMIN_OVERRIDE'
  | 'REGULARIZATION';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface AttendanceRecord {
  readonly id: string;
  readonly employeeId: string;
  readonly attendanceDate: LocalDateString;
  readonly status: AttendanceStatus;
  /** Informational timestamps only — never affect attendance-day counts or salary calculation. */
  readonly firstCheckInUtc: Date | null;
  readonly lastCheckOutUtc: Date | null;
  readonly isRegularized: boolean;
  readonly regularizationId: string | null;
  readonly leaveRequestId: string | null;
  readonly source?: PunchSource;
  readonly notes: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface AttendancePunch {
  readonly id: string;
  readonly employeeId: string;
  readonly attendanceRecordId: string;
  readonly punchType: PunchType;
  readonly occurredAtUtc: Date;
  readonly source: PunchSource;
  readonly ipAddress: string | null;
  readonly metadataJson: Record<string, unknown> | null;
  readonly idempotencyKey: string | null;
  readonly createdAt: Date;
}

export interface AttendanceRegularizationRequest {
  readonly id: string;
  readonly employeeId: string;
  readonly attendanceRecordId: string | null;
  readonly attendanceDate: LocalDateString;
  readonly requestedCheckInUtc: Date | null;
  readonly requestedCheckOutUtc: Date | null;
  readonly reason: string;
  readonly status: ApprovalStatus;
  readonly reviewedByUserId: string | null;
  readonly reviewedAt: Date | null;
  readonly reviewComment: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
