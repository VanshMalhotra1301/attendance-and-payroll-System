import type { LocalDateString } from '@shared/kernel';

export type HalfDayPortion = 'NONE' | 'FIRST_HALF' | 'SECOND_HALF';
export type LeaveApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeaveType {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isPaid: boolean;
  readonly annualQuotaHalfDays: number;
  readonly maxCarryForwardHalfDays: number;
  readonly allowHalfDay: boolean;
  readonly allowNegative: boolean;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface LeaveBalance {
  readonly id: string;
  readonly employeeId: string;
  readonly leaveTypeId: string;
  readonly leaveYear: number;
  readonly allocatedHalfDays: number;
  readonly carriedForwardHalfDays: number;
  readonly usedHalfDays: number;
  readonly pendingHalfDays: number;
  readonly version: number;
  readonly updatedAt: Date;
}

export interface LeaveRequest {
  readonly id: string;
  readonly employeeId: string;
  readonly leaveTypeId: string;
  readonly startDate: LocalDateString;
  readonly endDate: LocalDateString;
  readonly halfDayPortion: HalfDayPortion;
  readonly totalHalfDays: number;
  readonly reason: string;
  readonly status: LeaveApprovalStatus;
  readonly reviewedByUserId: string | null;
  readonly reviewedAt: Date | null;
  readonly reviewComment: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export function computeAvailableHalfDays(balance: LeaveBalance): number {
  return (
    balance.allocatedHalfDays +
    balance.carriedForwardHalfDays -
    balance.usedHalfDays -
    balance.pendingHalfDays
  );
}
