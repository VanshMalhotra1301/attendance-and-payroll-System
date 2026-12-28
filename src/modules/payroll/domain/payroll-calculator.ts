import {
  addDaysToLocalDate,
  getDaysInMonth,
  getLocalDateDayOfWeek,
} from '@modules/attendance/domain/attendance-evaluator';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import type { Employee, EmployeeSalaryPackage } from '@modules/employee/domain/employee';
import { asLocalDate, type LocalDateString } from '@shared/kernel';
import {
  compareYearMonth,
  type EmployeeAdvance,
  type PayrollEntryLineItem,
  type PayrollPolicy,
  type RoundingMode,
  type SalaryComponent,
  type SalaryComponentCategory,
} from './payroll';

/** Bhawani Auto Parts fixed 30-day salary divisor (30 days = 60 half-days). */
export const FIXED_DIVISOR_DAYS = 30;
export const FIXED_DIVISOR_HALF_DAYS = 60;

export interface ParsedPayrollPolicyConfig {
  readonly unmarkedDaysAsPresent: boolean;
}

export function extractPolicyConfig(policy: PayrollPolicy): ParsedPayrollPolicyConfig {
  const raw = policy.statutoryConfigJson ?? {};
  const unmarkedDaysAsPresent =
    typeof raw.unmarkedDaysAsPresent === 'boolean' ? raw.unmarkedDaysAsPresent : false;

  return {
    unmarkedDaysAsPresent,
  };
}

export function buildPeriodBounds(year: number, month: number): {
  periodStart: LocalDateString;
  periodEnd: LocalDateString;
  calendarDays: number;
} {
  const mm = String(month).padStart(2, '0');
  const calendarDays = getDaysInMonth(year, month);
  return {
    periodStart: asLocalDate(`${year}-${mm}-01`),
    periodEnd: asLocalDate(`${year}-${mm}-${String(calendarDays).padStart(2, '0')}`),
    calendarDays,
  };
}

export function enumeratePeriodDates(
  periodStart: LocalDateString,
  periodEnd: LocalDateString,
): LocalDateString[] {
  const dates: LocalDateString[] = [];
  let cursor = periodStart;
  while (cursor <= periodEnd) {
    dates.push(cursor);
    if (cursor === periodEnd) break;
    cursor = addDaysToLocalDate(cursor, 1);
  }
  return dates;
}

export function roundScaledBigInt(
  numerator: bigint,
  denominator: bigint,
  mode: RoundingMode,
): bigint {
  if (denominator <= 0n || numerator === 0n) return 0n;

  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const q = absNum / denominator;
  const r = absNum % denominator;

  let absResult = q;
  if (r !== 0n) {
    switch (mode) {
      case 'FLOOR':
        absResult = negative ? q + 1n : q;
        break;
      case 'CEILING':
        absResult = negative ? q : q + 1n;
        break;
      case 'HALF_UP':
        if (r * 2n >= denominator) {
          absResult = q + 1n;
        }
        break;
      case 'BANKERS': {
        const cmp = r * 2n;
        if (cmp > denominator || (cmp === denominator && q % 2n !== 0n)) {
          absResult = q + 1n;
        }
        break;
      }
    }
  }
  return negative ? -absResult : absResult;
}

export interface PayrollAttendanceBreakdown {
  readonly periodCalendarDaysHalf: number;
  readonly divisorDaysHalf: number;
  readonly employedDaysHalf: number;
  readonly payableDaysHalf: number;
  readonly lopDaysHalf: number;
  readonly presentDays: number;
  readonly halfDays: number;
  readonly absentDays: number;
  readonly paidLeaveDaysHalf: number;
  readonly unpaidLeaveDaysHalf: number;
  readonly holidayDays: number;
  readonly weeklyOffsCount: number;
}

/**
 * Day-wise attendance aggregation for Bhawani Auto Parts Fixed-30-Day payroll.
 * - PRESENT: +1.0 payable day
 * - HALF_DAY: +0.5 payable days
 * - ABSENT: 0 payable days
 * - LEAVE: Paid leave adds payable day(s) when countPaidLeaveAsPayable=true; Unpaid leave adds 0
 * - HOLIDAY: Adds payable day(s) ONLY when policy.countHolidaysAsPayable=true
 */
export function summarizeAttendanceForPayroll(params: {
  periodDates: readonly LocalDateString[];
  joiningDate: LocalDateString;
  terminationDate: LocalDateString | null;
  records: readonly AttendanceRecord[];
  paidLeaveRequestIds: ReadonlySet<string>;
  leaveHalfDayRequestIds?: ReadonlySet<string>;
  weeklyOffDays: readonly number[];
  holidayDates: ReadonlySet<string>;
  policy: PayrollPolicy;
}): PayrollAttendanceBreakdown {
  const options = extractPolicyConfig(params.policy);
  const recordByDate = new Map(params.records.map((r) => [r.attendanceDate, r]));

  let employedDaysHalf = 0;
  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  let paidLeaveDaysHalf = 0;
  let unpaidLeaveDaysHalf = 0;
  let holidayDays = 0;
  let weeklyOffsCount = 0;
  let payableDaysHalf = 0;

  for (const date of params.periodDates) {
    const isEmployed =
      date >= params.joiningDate && (!params.terminationDate || date <= params.terminationDate);
    if (!isEmployed) {
      continue;
    }

    employedDaysHalf += 2;
    const isHoliday = params.holidayDates.has(date);
    const isWeeklyOff = params.weeklyOffDays.includes(getLocalDateDayOfWeek(date));
    const rec = recordByDate.get(date);

    if (rec) {
      switch (rec.status) {
        case 'PRESENT':
          presentDays++;
          payableDaysHalf += 2;
          break;
        case 'HALF_DAY':
          halfDays++;
          payableDaysHalf += 1;
          break;
        case 'LEAVE': {
          const isHalfLeave = Boolean(
            rec.leaveRequestId && params.leaveHalfDayRequestIds?.has(rec.leaveRequestId),
          );
          const leaveHalfWeight = isHalfLeave ? 1 : 2;
          const isPaid = Boolean(
            rec.leaveRequestId && params.paidLeaveRequestIds.has(rec.leaveRequestId),
          );
          if (isPaid) {
            paidLeaveDaysHalf += leaveHalfWeight;
            if (params.policy.countPaidLeaveAsPayable) {
              payableDaysHalf += leaveHalfWeight;
            }
          } else {
            unpaidLeaveDaysHalf += leaveHalfWeight;
          }
          break;
        }
        case 'HOLIDAY':
          holidayDays++;
          if (params.policy.countHolidaysAsPayable) {
            payableDaysHalf += 2;
          }
          break;
        case 'ABSENT':
          absentDays++;
          break;
      }
    } else if (isHoliday) {
      holidayDays++;
      if (params.policy.countHolidaysAsPayable) {
        payableDaysHalf += 2;
      }
    } else if (isWeeklyOff) {
      weeklyOffsCount++;
      if (params.policy.countWeeklyOffsAsPayable) {
        payableDaysHalf += 2;
      }
    } else if (options.unmarkedDaysAsPresent) {
      presentDays++;
      payableDaysHalf += 2;
    } else {
      absentDays++;
    }
  }

  const lopDaysHalf = Math.max(0, FIXED_DIVISOR_HALF_DAYS - payableDaysHalf);

  return {
    periodCalendarDaysHalf: params.periodDates.length * 2,
    divisorDaysHalf: FIXED_DIVISOR_HALF_DAYS,
    employedDaysHalf,
    payableDaysHalf,
    lopDaysHalf,
    presentDays,
    halfDays,
    absentDays,
    paidLeaveDaysHalf,
    unpaidLeaveDaysHalf,
    holidayDays,
    weeklyOffsCount,
  };
}

export interface AdvanceDeductionPlan {
  readonly advanceId: string;
  readonly amountMinor: bigint;
}

export interface ManualAdjustmentInput {
  readonly code: string;
  readonly name: string;
  readonly category: Extract<SalaryComponentCategory, 'EARNING' | 'DEDUCTION'>;
  readonly amountMinor: bigint;
  readonly notes: string | null;
}

export interface CalculatedEntryResult {
  readonly salaryPackageId: string | null;
  readonly monthlySalaryMinor: bigint;
  readonly dailySalaryMinor: bigint;
  readonly periodDaysHalf: number;
  readonly presentDays: number;
  readonly halfDays: number;
  readonly absentDays: number;
  readonly paidLeaveDaysHalf: number;
  readonly unpaidLeaveDaysHalf: number;
  readonly holidayDays: number;
  readonly payableDaysHalf: number;
  readonly lopDaysHalf: number;
  readonly attendanceSalaryMinor: bigint;
  readonly bonusMinor: bigint;
  readonly grossEarningsMinor: bigint;
  readonly totalDeductionsMinor: bigint;
  readonly employerContribMinor: bigint;
  readonly advanceDeductedMinor: bigint;
  readonly otherDeductionsMinor: bigint;
  readonly netPayMinor: bigint;
  readonly lineItems: readonly PayrollEntryLineItem[];
  readonly advancePlans: readonly AdvanceDeductionPlan[];
  readonly warnings: readonly string[];
  readonly attendanceSummary: PayrollAttendanceBreakdown;
}

/**
 * Bhawani Auto Parts Fixed 30-Day Salary Formula:
 * - Daily Salary = Monthly Fixed Salary / 30 (regardless of 28, 29, 30, or 31 days in month)
 * - Attendance-Based Earnings = (Monthly Fixed Salary * Payable Attendance Days) / 30
 * - Gross Earnings = Attendance-Based Earnings + Bonus / Separately Authorized Overtime
 * - Net Payable = Gross Earnings - Advances Recovered - Other Deductions
 */
export function calculateEmployeePayrollEntry(params: {
  payrollEntryId: string;
  runYear?: number;
  runMonth?: number;
  employee: Employee;
  salaryPackage: EmployeeSalaryPackage | null;
  componentsById: ReadonlyMap<string, SalaryComponent>;
  policy: PayrollPolicy;
  attendance: PayrollAttendanceBreakdown;
  eligibleAdvances: readonly EmployeeAdvance[];
  alreadyDeductedAdvanceIds: ReadonlySet<string>;
  manualAdjustments?: readonly ManualAdjustmentInput[];
  generateId: () => string;
}): CalculatedEntryResult {
  const warnings: string[] = [];
  const earningItems: PayrollEntryLineItem[] = [];
  const deductionItems: PayrollEntryLineItem[] = [];
  const employerItems: PayrollEntryLineItem[] = [];

  if (!params.salaryPackage) {
    warnings.push('No active salary package configured; monthly salary defaulted to 0.');
  }

  let monthlyBasicMinor = 0n;
  let monthlyPackageEarningsMinor = 0n;

  interface ResolvedPkgItem {
    componentId: string;
    code: string;
    name: string;
    category: SalaryComponentCategory;
    monthlyAmountMinor: bigint;
  }
  const resolvedEarnings: ResolvedPkgItem[] = [];
  const resolvedDeductionsAndContribs: ResolvedPkgItem[] = [];

  if (params.salaryPackage) {
    const items = params.salaryPackage.items;
    if (items.length === 0) {
      monthlyBasicMinor = params.salaryPackage.monthlyCtcMinor;
      monthlyPackageEarningsMinor = params.salaryPackage.monthlyCtcMinor;
      resolvedEarnings.push({
        componentId: 'pkg-base',
        code: 'BASIC',
        name: 'Monthly Fixed Salary',
        category: 'EARNING',
        monthlyAmountMinor: params.salaryPackage.monthlyCtcMinor,
      });
    } else {
      for (const item of items) {
        const comp = params.componentsById.get(item.componentId);
        const category = comp?.category ?? 'EARNING';
        const code = comp?.code ?? 'COMP';
        if (category === 'EARNING' && item.calcType === 'FIXED') {
          const amt = item.amountMinor ?? 0n;
          if (code === 'BASIC' || monthlyBasicMinor === 0n) {
            monthlyBasicMinor = amt;
          }
        }
      }
      if (monthlyBasicMinor === 0n) {
        monthlyBasicMinor = params.salaryPackage.monthlyCtcMinor;
      }

      for (const item of items) {
        const comp = params.componentsById.get(item.componentId);
        const category = comp?.category ?? 'EARNING';
        if (category !== 'EARNING') continue;

        let amt = 0n;
        if (item.calcType === 'FIXED') {
          amt = item.amountMinor ?? 0n;
        } else if (item.calcType === 'PERCENT_OF_BASIC') {
          const bps = BigInt(item.basisPoints ?? comp?.defaultBasisPoints ?? 0);
          amt = roundScaledBigInt(monthlyBasicMinor * bps, 10000n, params.policy.roundingMode);
        } else if (item.calcType === 'PERCENT_OF_GROSS') {
          const bps = BigInt(item.basisPoints ?? comp?.defaultBasisPoints ?? 0);
          amt = roundScaledBigInt(
            params.salaryPackage.monthlyCtcMinor * bps,
            10000n,
            params.policy.roundingMode,
          );
        }

        monthlyPackageEarningsMinor += amt;
        resolvedEarnings.push({
          componentId: item.componentId,
          code: comp?.code ?? 'EARNING',
          name: comp?.name ?? 'Earning Component',
          category: 'EARNING',
          monthlyAmountMinor: amt,
        });
      }

      for (const item of items) {
        const comp = params.componentsById.get(item.componentId);
        const category = comp?.category ?? 'DEDUCTION';
        if (category === 'EARNING') continue;

        let amt = 0n;
        if (item.calcType === 'FIXED') {
          amt = item.amountMinor ?? 0n;
        } else if (item.calcType === 'PERCENT_OF_BASIC') {
          const bps = BigInt(item.basisPoints ?? comp?.defaultBasisPoints ?? 0);
          amt = roundScaledBigInt(monthlyBasicMinor * bps, 10000n, params.policy.roundingMode);
        } else if (item.calcType === 'PERCENT_OF_GROSS') {
          const bps = BigInt(item.basisPoints ?? comp?.defaultBasisPoints ?? 0);
          const refGross =
            monthlyPackageEarningsMinor > 0n
              ? monthlyPackageEarningsMinor
              : params.salaryPackage.monthlyCtcMinor;
          amt = roundScaledBigInt(refGross * bps, 10000n, params.policy.roundingMode);
        } else if (item.calcType === 'STATUTORY_PLACEHOLDER') {
          const bps = BigInt(item.basisPoints ?? comp?.defaultBasisPoints ?? 0);
          amt =
            item.amountMinor ??
            roundScaledBigInt(monthlyBasicMinor * bps, 10000n, params.policy.roundingMode);
        }

        resolvedDeductionsAndContribs.push({
          componentId: item.componentId,
          code: comp?.code ?? (category === 'DEDUCTION' ? 'DED' : 'ER_CONTRIB'),
          name: comp?.name ?? 'Deduction Component',
          category,
          monthlyAmountMinor: amt,
        });
      }
    }
  }

  // Exact Fixed 30-Day Calculations
  const monthlySalaryMinor = monthlyPackageEarningsMinor;
  const dailySalaryMinor = roundScaledBigInt(
    monthlySalaryMinor,
    BigInt(FIXED_DIVISOR_DAYS),
    params.policy.roundingMode,
  );
  const payableDaysHalfBig = BigInt(params.attendance.payableDaysHalf);
  const attendanceSalaryMinor = roundScaledBigInt(
    monthlySalaryMinor * payableDaysHalfBig,
    BigInt(FIXED_DIVISOR_HALF_DAYS),
    params.policy.roundingMode,
  );

  // Distribute exact fixed-30 attendance earnings across earning components
  if (resolvedEarnings.length > 0 && attendanceSalaryMinor > 0n) {
    const payableLabel = `${params.attendance.payableDaysHalf / 2}d / 30d basis`;
    const scaledAmounts = resolvedEarnings.map((item) =>
      roundScaledBigInt(
        item.monthlyAmountMinor * payableDaysHalfBig,
        BigInt(FIXED_DIVISOR_HALF_DAYS),
        params.policy.roundingMode,
      ),
    );
    const sumScaled = scaledAmounts.reduce((acc, v) => acc + v, 0n);
    const remainder = attendanceSalaryMinor - sumScaled;
    if (remainder !== 0n && scaledAmounts.length > 0) {
      let maxIdx = 0;
      for (let i = 1; i < scaledAmounts.length; i++) {
        if (scaledAmounts[i]! > scaledAmounts[maxIdx]!) maxIdx = i;
      }
      scaledAmounts[maxIdx] = scaledAmounts[maxIdx]! + remainder;
    }

    resolvedEarnings.forEach((item, idx) => {
      earningItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: item.componentId === 'pkg-base' ? null : item.componentId,
        code: item.code,
        name: item.name,
        category: 'EARNING',
        amountMinor: scaledAmounts[idx]!,
        isAdjustment: false,
        notes: `Fixed 30-day rate (${payableLabel})`,
      });
    });
  } else if (resolvedEarnings.length > 0) {
    // 0 payable days -> keep explicit 0 line item for clarity
    earningItems.push({
      id: params.generateId(),
      payrollEntryId: params.payrollEntryId,
      componentId:
        resolvedEarnings[0]!.componentId === 'pkg-base' ? null : resolvedEarnings[0]!.componentId,
      code: resolvedEarnings[0]!.code,
      name: resolvedEarnings[0]!.name,
      category: 'EARNING',
      amountMinor: 0n,
      isAdjustment: false,
      notes: '0 payable attendance days',
    });
  }

  // Package Deductions & Employer Contributions (only applied when attendance earnings > 0)
  for (const item of resolvedDeductionsAndContribs) {
    const applied = attendanceSalaryMinor > 0n ? item.monthlyAmountMinor : 0n;
    const li: PayrollEntryLineItem = {
      id: params.generateId(),
      payrollEntryId: params.payrollEntryId,
      componentId: item.componentId,
      code: item.code,
      name: item.name,
      category: item.category,
      amountMinor: applied,
      isAdjustment: false,
      notes: applied === 0n ? 'Skipped on zero attendance earnings' : null,
    };
    if (item.category === 'DEDUCTION') {
      deductionItems.push(li);
    } else {
      employerItems.push(li);
    }
  }

  // 2) Separately Authorized Bonuses, Incentives, Overtime & Manual Deductions
  let bonusMinor = 0n;
  for (const adj of params.manualAdjustments ?? []) {
    const li: PayrollEntryLineItem = {
      id: params.generateId(),
      payrollEntryId: params.payrollEntryId,
      componentId: null,
      code: adj.code,
      name: adj.name,
      category: adj.category,
      amountMinor: adj.amountMinor,
      isAdjustment: true,
      notes: adj.notes,
    };
    if (adj.category === 'EARNING') {
      earningItems.push(li);
      bonusMinor += adj.amountMinor;
    } else {
      deductionItems.push(li);
    }
  }

  const grossEarningsMinor = attendanceSalaryMinor + bonusMinor;
  const otherDeductionsMinor = deductionItems.reduce((sum, x) => sum + x.amountMinor, 0n);
  let availableBeforeAdvance = grossEarningsMinor - otherDeductionsMinor;

  // 3) Full Advance Deduction (entire outstanding balance in one go, never exceeds available salary)
  const advancePlans: AdvanceDeductionPlan[] = [];
  let advanceDeductedMinor = 0n;

  if (params.policy.autoDeductApprovedAdvances && availableBeforeAdvance > 0n) {
    const sortedAdvances = [...params.eligibleAdvances].sort(
      (a, b) =>
        a.advanceDate.localeCompare(b.advanceDate) ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );

    for (const adv of sortedAdvances) {
      if (adv.status === 'DEDUCTED' || adv.remainingBalanceMinor <= 0n) {
        continue;
      }
      if (
        params.runYear !== undefined &&
        params.runMonth !== undefined &&
        compareYearMonth(adv.applicableYear, adv.applicableMonth, params.runYear, params.runMonth) > 0
      ) {
        continue;
      }
      if (params.alreadyDeductedAdvanceIds.has(adv.id)) {
        warnings.push(`Skipped duplicate advance deduction for ${adv.id.slice(0, 8)}.`);
        continue;
      }

      const desired = adv.remainingBalanceMinor;
      const actual = desired <= availableBeforeAdvance ? desired : availableBeforeAdvance;
      if (actual <= 0n) break;

      if (actual < desired) {
        warnings.push(
          `Partial advance recovery for advance dated ${adv.advanceDate}: deducted ${(Number(actual) / 100).toFixed(2)}, carrying forward ${(Number(desired - actual) / 100).toFixed(2)}.`,
        );
      }

      advanceDeductedMinor += actual;
      availableBeforeAdvance -= actual;
      advancePlans.push({ advanceId: adv.id, amountMinor: actual });
      deductionItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: null,
        code: 'ADV_REC',
        name:
          actual < desired
            ? `Salary Advance Deduction (${adv.advanceDate}, Partial)`
            : `Salary Advance Deduction (${adv.advanceDate})`,
        category: 'DEDUCTION',
        amountMinor: actual,
        isAdjustment: true,
        notes: `ADV:${adv.id}`,
      });
    }
  }

  const totalDeductionsMinor = otherDeductionsMinor + advanceDeductedMinor;
  const employerContribMinor = employerItems.reduce((sum, x) => sum + x.amountMinor, 0n);
  const netPayMinor = grossEarningsMinor - totalDeductionsMinor;

  if (netPayMinor < 0n) {
    warnings.push('Net payable is negative because deductions exceed gross earnings.');
  }

  return {
    salaryPackageId: params.salaryPackage?.id ?? null,
    monthlySalaryMinor,
    dailySalaryMinor,
    periodDaysHalf: FIXED_DIVISOR_HALF_DAYS,
    presentDays: params.attendance.presentDays,
    halfDays: params.attendance.halfDays,
    absentDays: params.attendance.absentDays,
    paidLeaveDaysHalf: params.attendance.paidLeaveDaysHalf,
    unpaidLeaveDaysHalf: params.attendance.unpaidLeaveDaysHalf,
    holidayDays: params.attendance.holidayDays,
    payableDaysHalf: params.attendance.payableDaysHalf,
    lopDaysHalf: params.attendance.lopDaysHalf,
    attendanceSalaryMinor,
    bonusMinor,
    grossEarningsMinor,
    totalDeductionsMinor,
    employerContribMinor,
    advanceDeductedMinor,
    otherDeductionsMinor,
    netPayMinor,
    lineItems: [...earningItems, ...deductionItems, ...employerItems],
    advancePlans,
    warnings,
    attendanceSummary: params.attendance,
  };
}
