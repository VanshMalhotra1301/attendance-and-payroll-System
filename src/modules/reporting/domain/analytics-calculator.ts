import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import type { Employee } from '@modules/employee/domain/employee';
import type { LeaveRequest } from '@modules/leave/domain/leave';
import {
  derivePaymentSettlementStatus,
  type PayrollEntry,
  type PayrollPolicy,
  type PayrollRun,
  type SalaryPayment,
} from '@modules/payroll/domain/payroll';
import type {
  AttendanceTrendPointDto,
  EmployeeAttendanceOverviewRowDto,
  EmployeePayableSummaryRowDto,
  PayrollTrendPointDto,
} from '@shared/contracts';
import type { LocalDateString } from '@shared/kernel';

export interface DailyAttendanceMetrics {
  readonly presentCount: number;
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
        case 'HALF_DAY':
          halfDayCount++;
          break;
        case 'LEAVE':
          onLeaveCount++;
          break;
        case 'ABSENT':
          absentCount++;
          break;
        case 'HOLIDAY':
          break;
      }
    } else if (onLeaveSet.has(emp.id) || emp.status === 'ON_LEAVE') {
      onLeaveCount++;
    }
  }

  return {
    presentCount,
    halfDayCount,
    absentCount,
    onLeaveCount,
  };
}

export function computeMonthlyAttendancePercentage(records: readonly AttendanceRecord[]): number {
  let numerator = 0;
  let denominator = 0;

  for (const rec of records) {
    if (rec.status === 'HOLIDAY') continue;
    denominator += 1;
    if (rec.status === 'PRESENT') {
      numerator += 1;
    } else if (rec.status === 'HALF_DAY') {
      numerator += 0.5;
    }
  }

  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function computeTotalPresentDaysThisMonth(records: readonly AttendanceRecord[]): number {
  let totalHalf = 0;
  for (const rec of records) {
    if (rec.status === 'PRESENT') totalHalf += 2;
    else if (rec.status === 'HALF_DAY') totalHalf += 1;
  }
  return Math.round((totalHalf / 2) * 10) / 10;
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
      halfDay: 0,
      absent: 0,
      leave: 0,
      holiday: 0,
    };

    const next = { ...existing };
    switch (rec.status) {
      case 'PRESENT':
        next.present += 1;
        break;
      case 'HALF_DAY':
        next.halfDay += 1;
        break;
      case 'ABSENT':
        next.absent += 1;
        break;
      case 'LEAVE':
        next.leave += 1;
        break;
      case 'HOLIDAY':
        next.holiday += 1;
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

export function buildEmployeeAttendanceOverview(params: {
  employees: readonly Employee[];
  records: readonly AttendanceRecord[];
  deptMap: ReadonlyMap<string, string>;
  paidLeaveRequestIds?: ReadonlySet<string>;
  leaveHalfDayRequestIds?: ReadonlySet<string>;
  policy?: Pick<PayrollPolicy, 'countHolidaysAsPayable' | 'countPaidLeaveAsPayable'> | null;
}): EmployeeAttendanceOverviewRowDto[] {
  const countHolidays = params.policy?.countHolidaysAsPayable ?? false;
  const countPaidLeave = params.policy?.countPaidLeaveAsPayable ?? true;
  const byEmp = new Map<string, AttendanceRecord[]>();
  for (const r of params.records) {
    const list = byEmp.get(r.employeeId) ?? [];
    list.push(r);
    byEmp.set(r.employeeId, list);
  }

  return [...params.employees]
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
    .map((emp) => {
      const recs = byEmp.get(emp.id) ?? [];
      let presentDays = 0;
      let halfDays = 0;
      let absentDays = 0;
      let leaveDays = 0;
      let holidayDays = 0;
      let payableHalf = 0;

      for (const r of recs) {
        switch (r.status) {
          case 'PRESENT':
            presentDays++;
            payableHalf += 2;
            break;
          case 'HALF_DAY':
            halfDays++;
            payableHalf += 1;
            break;
          case 'ABSENT':
            absentDays++;
            break;
          case 'LEAVE': {
            leaveDays++;
            if (
              countPaidLeave &&
              r.leaveRequestId &&
              params.paidLeaveRequestIds?.has(r.leaveRequestId)
            ) {
              const halfWeight = params.leaveHalfDayRequestIds?.has(r.leaveRequestId) ? 1 : 2;
              payableHalf += halfWeight;
            }
            break;
          }
          case 'HOLIDAY':
            holidayDays++;
            if (countHolidays) payableHalf += 2;
            break;
        }
      }

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: `${emp.firstName} ${emp.lastName}`.trim(),
        departmentName: emp.departmentId ? (params.deptMap.get(emp.departmentId) ?? 'General') : 'General',
        presentDays,
        halfDays,
        absentDays,
        leaveDays,
        holidayDays,
        payableDays: payableHalf / 2,
        attendancePct: computeMonthlyAttendancePercentage(recs),
      };
    });
}

export function buildEmployeePayableSummary(params: {
  entries: readonly PayrollEntry[];
  runStatus: PayrollRun['status'];
  empMap: ReadonlyMap<string, Employee>;
  paidByEntry: ReadonlyMap<string, bigint>;
}): EmployeePayableSummaryRowDto[] {
  const isFinalized = params.runStatus === 'FINALIZED' || params.runStatus === 'PAID';
  return [...params.entries]
    .sort((a, b) => {
      const codeA = params.empMap.get(a.employeeId)?.employeeCode ?? a.employeeId;
      const codeB = params.empMap.get(b.employeeId)?.employeeCode ?? b.employeeId;
      return codeA.localeCompare(codeB);
    })
    .map((entry) => {
      const emp = params.empMap.get(entry.employeeId);
      const paidMinor = params.paidByEntry.get(entry.id) ?? 0n;
      const remainingMinor = entry.netPayMinor > paidMinor ? entry.netPayMinor - paidMinor : 0n;
      return {
        employeeId: entry.employeeId,
        employeeCode: emp?.employeeCode ?? entry.employeeId.slice(0, 8),
        fullName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
        monthlySalaryMinor: Number(entry.monthlySalaryMinor),
        dailySalaryMinor: Number(entry.dailySalaryMinor),
        payableDays: entry.payableDaysHalf / 2,
        attendanceSalaryMinor: Number(entry.attendanceSalaryMinor),
        bonusMinor: Number(entry.bonusMinor),
        advanceDeductedMinor: Number(entry.advanceDeductedMinor),
        otherDeductionsMinor: Number(entry.otherDeductionsMinor),
        netPayMinor: Number(entry.netPayMinor),
        paidMinor: Number(paidMinor),
        remainingMinor: Number(remainingMinor),
        paymentStatus: derivePaymentSettlementStatus(entry.netPayMinor, paidMinor, isFinalized),
      };
    });
}
