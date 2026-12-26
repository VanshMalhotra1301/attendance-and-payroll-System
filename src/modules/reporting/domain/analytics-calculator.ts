import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import type { Employee } from '@modules/employee/domain/employee';
import type { LeaveRequest } from '@modules/leave/domain/leave';
import type { PayrollRun, SalaryPayment } from '@modules/payroll/domain/payroll';
import type {
  AttendanceTrendPointDto,
  PayrollTrendPointDto,
} from '@shared/contracts';
import type { LocalDateString } from '@shared/kernel';

export interface DailyAttendanceMetrics {
  readonly presentCount: number;
  readonly lateCount: number;
  readonly halfDayCount: number;
  readonly absentCount: number;
  readonly onLeaveCount: number;
}

export function computeDailyAttendanceSnapshot(params: {
  asOfDate: LocalDateString;
  activeEmployees: readonly Employee[];
  recordsForDate: readonly AttendanceRecord[];
  approvedLeaves: readonly LeaveRequest[];
}): DailyAttendanceMetrics {
  const recByEmp = new Map(params.recordsForDate.map((r) => [r.employeeId, r]));
  const onLeaveSet = new Set<string>();
  for (const lr of params.approvedLeaves) {
    if (lr.status === 'APPROVED' && lr.startDate <= params.asOfDate && lr.endDate >= params.asOfDate) {
      onLeaveSet.add(lr.employeeId);
    }
  }

  let presentCount = 0;
  let lateCount = 0;
  let halfDayCount = 0;
  let absentCount = 0;
  let onLeaveCount = 0;

  for (const emp of params.activeEmployees) {
    const rec = recByEmp.get(emp.id);
    if (rec) {
      switch (rec.status) {
        case 'PRESENT':
          presentCount++;
          break;
        case 'LATE':
          lateCount++;
          break;
        case 'HALF_DAY':
          halfDayCount++;
          break;
        case 'ON_LEAVE':
          onLeaveCount++;
          break;
        case 'ABSENT':
        case 'MISSED_PUNCH':
          absentCount++;
          break;
        default:
          break;
      }
    } else if (onLeaveSet.has(emp.id) || emp.status === 'ON_LEAVE') {
      onLeaveCount++;
    }
  }

  return {
    presentCount,
    lateCount,
    halfDayCount,
    absentCount,
    onLeaveCount,
  };
}

export function computeMonthlyAttendancePercentage(records: readonly AttendanceRecord[]): number {
  let numerator = 0;
  let denominator = 0;

  for (const rec of records) {
    if (rec.status === 'HOLIDAY' || rec.status === 'WEEKLY_OFF') continue;
    denominator += 1;
    if (rec.status === 'PRESENT' || rec.status === 'LATE') {
      numerator += 1;
    } else if (rec.status === 'HALF_DAY') {
      numerator += 0.5;
    }
  }

  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function buildAttendanceTrends(
  records: readonly AttendanceRecord[],
): AttendanceTrendPointDto[] {
  const grouped = new Map<string, AttendanceTrendPointDto>();

  for (const rec of records) {
    const existing = grouped.get(rec.attendanceDate) ?? {
      date: rec.attendanceDate,
      label: rec.attendanceDate.slice(5),
      present: 0,
      late: 0,
      halfDay: 0,
      absent: 0,
      onLeave: 0,
      overtimeMinutes: 0,
    };

    const next = { ...existing, overtimeMinutes: existing.overtimeMinutes + rec.overtimeMinutes };
    switch (rec.status) {
      case 'PRESENT':
        next.present += 1;
        break;
      case 'LATE':
        next.late += 1;
        break;
      case 'HALF_DAY':
        next.halfDay += 1;
        break;
      case 'ON_LEAVE':
        next.onLeave += 1;
        break;
      case 'ABSENT':
      case 'MISSED_PUNCH':
        next.absent += 1;
        break;
      default:
        break;
    }
    grouped.set(rec.attendanceDate, next);
  }

  return Array.from(grouped.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function buildPayrollTrends(
  runs: readonly PayrollRun[],
  payments: readonly SalaryPayment[],
): PayrollTrendPointDto[] {
  const paidByRun = new Map<string, bigint>();
  for (const p of payments) {
    if (p.status === 'PAID') {
      paidByRun.set(p.payrollRunId, (paidByRun.get(p.payrollRunId) ?? 0n) + p.amountMinor);
    }
  }

  return runs
    .filter((r) => r.status !== 'VOIDED')
    .sort((a, b) => a.year - b.year || a.month - b.month)
    .map((r) => {
      const paidMinor = paidByRun.get(r.id) ?? 0n;
      return {
        period: `${r.year}-${String(r.month).padStart(2, '0')}`,
        year: r.year,
        month: r.month,
        status: r.status,
        grossMajor: Math.round(Number(r.totalGrossMinor)) / 100,
        deductionsMajor: Math.round(Number(r.totalDeductionsMinor)) / 100,
        netPayMajor: Math.round(Number(r.totalNetMinor)) / 100,
        paidMajor: Math.round(Number(paidMinor)) / 100,
        employeeCount: r.employeeCount,
      };
    });
}
