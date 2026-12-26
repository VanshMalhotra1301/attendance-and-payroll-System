import {
  addDaysToLocalDate,
  getDaysInMonth,
  getLocalDateDayOfWeek,
} from '@modules/attendance/domain/attendance-evaluator';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import type { Employee, EmployeeSalaryPackage } from '@modules/employee/domain/employee';
import { asLocalDate, type LocalDateString } from '@shared/kernel';
import type {
  EmployeeAdvance,
  PayrollEntryLineItem,
  PayrollPolicy,
  ProrationBasis,
  RoundingMode,
  SalaryComponent,
  SalaryComponentCategory,
} from './payroll';

export interface ParsedPayrollPolicyConfig {
  readonly customDivisorDays: number | null;
  readonly unmarkedDaysAsPresent: boolean;
  readonly dailyWorkHours: number;
}

export function extractPolicyConfig(policy: PayrollPolicy): ParsedPayrollPolicyConfig {
  const raw = policy.statutoryConfigJson ?? {};
  const customDivisorDays =
    typeof raw.customDivisorDays === 'number' &&
    Number.isInteger(raw.customDivisorDays) &&
    raw.customDivisorDays >= 15 &&
    raw.customDivisorDays <= 31
      ? raw.customDivisorDays
      : null;
  const unmarkedDaysAsPresent =
    typeof raw.unmarkedDaysAsPresent === 'boolean' ? raw.unmarkedDaysAsPresent : true;
  const dailyWorkHours =
    typeof raw.dailyWorkHours === 'number' && raw.dailyWorkHours >= 4 && raw.dailyWorkHours <= 16
      ? Math.round(raw.dailyWorkHours)
      : 8;

  return {
    customDivisorDays,
    unmarkedDaysAsPresent,
    dailyWorkHours,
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
  if (denominator <= 0n) return 0n;
  if (numerator === 0n) return 0n;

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

export function resolveDivisorHalfDays(params: {
  periodDates: readonly LocalDateString[];
  prorationBasis: ProrationBasis;
  customDivisorDays: number | null;
  weeklyOffDays: readonly number[];
  holidayDates: ReadonlySet<string>;
}): number {
  if (params.customDivisorDays !== null && params.customDivisorDays > 0) {
    return params.customDivisorDays * 2;
  }
  if (params.prorationBasis === 'FIXED_30_DAYS') {
    return 60;
  }
  if (params.prorationBasis === 'CALENDAR_DAYS') {
    return params.periodDates.length * 2;
  }
  const scheduled = params.periodDates.filter(
    (d) => !params.holidayDates.has(d) && !params.weeklyOffDays.includes(getLocalDateDayOfWeek(d)),
  ).length;
  return Math.max(2, scheduled * 2);
}

export interface PayrollAttendanceBreakdown {
  readonly periodCalendarDaysHalf: number;
  readonly divisorDaysHalf: number;
  readonly employedDaysHalf: number;
  readonly payableDaysHalf: number;
  readonly lopDaysHalf: number;
  readonly presentDays: number;
  readonly lateDays: number;
  readonly halfDayUnpaidCount: number;
  readonly halfDayPaidLeaveCount: number;
  readonly paidLeaveDays: number;
  readonly unpaidLeaveDays: number;
  readonly absentDays: number;
  readonly holidaysCount: number;
  readonly weeklyOffsCount: number;
  readonly latePenaltyHalfDays: number;
  readonly overtimeMinutes: number;
  readonly absentAndUnpaidLeaveHalf: number;
}

export function summarizeAttendanceForPayroll(params: {
  periodDates: readonly LocalDateString[];
  joiningDate: LocalDateString;
  terminationDate: LocalDateString | null;
  records: readonly AttendanceRecord[];
  paidLeaveRequestIds: ReadonlySet<string>;
  weeklyOffDays: readonly number[];
  holidayDates: ReadonlySet<string>;
  policy: PayrollPolicy;
}): PayrollAttendanceBreakdown {
  const options = extractPolicyConfig(params.policy);
  const recordByDate = new Map(params.records.map((r) => [r.attendanceDate, r]));

  const divisorDaysHalf = resolveDivisorHalfDays({
    periodDates: params.periodDates,
    prorationBasis: params.policy.prorationBasis,
    customDivisorDays: options.customDivisorDays,
    weeklyOffDays: params.weeklyOffDays,
    holidayDates: params.holidayDates,
  });

  let employedDaysHalf = 0;
  let presentDays = 0;
  let lateDays = 0;
  let halfDayUnpaidCount = 0;
  let halfDayPaidLeaveCount = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let absentDays = 0;
  let holidaysCount = 0;
  let weeklyOffsCount = 0;
  let overtimeMinutes = 0;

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
      overtimeMinutes += Math.max(0, rec.overtimeMinutes);
      switch (rec.status) {
        case 'PRESENT':
          presentDays++;
          break;
        case 'LATE':
          lateDays++;
          break;
        case 'HALF_DAY':
          if (rec.leaveRequestId && params.paidLeaveRequestIds.has(rec.leaveRequestId)) {
            halfDayPaidLeaveCount++;
          } else {
            halfDayUnpaidCount++;
          }
          break;
        case 'ON_LEAVE':
          if (rec.leaveRequestId && params.paidLeaveRequestIds.has(rec.leaveRequestId)) {
            paidLeaveDays++;
          } else {
            unpaidLeaveDays++;
          }
          break;
        case 'HOLIDAY':
          holidaysCount++;
          break;
        case 'WEEKLY_OFF':
          weeklyOffsCount++;
          break;
        case 'ABSENT':
        case 'MISSED_PUNCH':
          absentDays++;
          break;
      }
    } else if (isHoliday) {
      holidaysCount++;
    } else if (isWeeklyOff) {
      weeklyOffsCount++;
    } else if (!options.unmarkedDaysAsPresent) {
      absentDays++;
    } else {
      presentDays++;
    }
  }

  const latePenaltyHalfDays =
    params.policy.lateGracePenaltyEnabled && params.policy.lateCountPerHalfDay > 0
      ? Math.floor(lateDays / params.policy.lateCountPerHalfDay)
      : 0;

  const absentAndUnpaidLeaveHalf = (absentDays + unpaidLeaveDays) * 2;
  const rawLopHalf = absentAndUnpaidLeaveHalf + halfDayUnpaidCount + latePenaltyHalfDays;
  const lopDaysHalf = Math.min(employedDaysHalf, rawLopHalf);
  const payableDaysHalf = Math.max(0, employedDaysHalf - lopDaysHalf);

  return {
    periodCalendarDaysHalf: params.periodDates.length * 2,
    divisorDaysHalf,
    employedDaysHalf,
    payableDaysHalf,
    lopDaysHalf,
    presentDays,
    lateDays,
    halfDayUnpaidCount,
    halfDayPaidLeaveCount,
    paidLeaveDays,
    unpaidLeaveDays,
    absentDays,
    holidaysCount,
    weeklyOffsCount,
    latePenaltyHalfDays,
    overtimeMinutes,
    absentAndUnpaidLeaveHalf,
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
  readonly periodDaysHalf: number;
  readonly payableDaysHalf: number;
  readonly lopDaysHalf: number;
  readonly overtimeMinutes: number;
  readonly monthlyConfiguredEarningsMinor: bigint;
  readonly grossEarningsMinor: bigint;
  readonly totalDeductionsMinor: bigint;
  readonly employerContribMinor: bigint;
  readonly advanceDeductedMinor: bigint;
  readonly netPayMinor: bigint;
  readonly lineItems: readonly PayrollEntryLineItem[];
  readonly advancePlans: readonly AdvanceDeductionPlan[];
  readonly warnings: readonly string[];
  readonly attendanceSummary: PayrollAttendanceBreakdown;
}

export function calculateEmployeePayrollEntry(params: {
  payrollEntryId: string;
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
  const options = extractPolicyConfig(params.policy);
  const warnings: string[] = [];
  const earningItems: PayrollEntryLineItem[] = [];
  const deductionItems: PayrollEntryLineItem[] = [];
  const employerItems: PayrollEntryLineItem[] = [];

  if (!params.salaryPackage) {
    warnings.push('No active salary package configured; gross base earnings defaulted to 0.');
  }

  // 1) Resolve monthly package earnings & package deductions independently
  let monthlyBasicMinor = 0n;
  let monthlyPackageGrossMinor = 0n;

  interface ResolvedPkgItem {
    componentId: string;
    code: string;
    name: string;
    category: SalaryComponentCategory;
    isProrated: boolean;
    monthlyAmountMinor: bigint;
  }
  const resolvedPkgItems: ResolvedPkgItem[] = [];

  if (params.salaryPackage) {
    const items = params.salaryPackage.items;
    if (items.length === 0) {
      monthlyBasicMinor = params.salaryPackage.monthlyCtcMinor;
      monthlyPackageGrossMinor = params.salaryPackage.monthlyCtcMinor;
      resolvedPkgItems.push({
        componentId: 'pkg-base',
        code: 'BASIC',
        name: 'Monthly Base Salary',
        category: 'EARNING',
        isProrated: true,
        monthlyAmountMinor: params.salaryPackage.monthlyCtcMinor,
      });
    } else {
      // First pass: find FIXED earning items (and BASIC specifically)
      for (const item of items) {
        const comp = params.componentsById.get(item.componentId);
        const category = comp?.category ?? 'EARNING';
        const code = comp?.code ?? 'COMP';
        if (category === 'EARNING' && item.calcType === 'FIXED') {
          const amt = item.amountMinor ?? 0n;
          if (code === 'BASIC' || monthlyBasicMinor === 0n) {
            if (code === 'BASIC') {
              monthlyBasicMinor = amt;
            } else if (monthlyBasicMinor === 0n) {
              monthlyBasicMinor = amt;
            }
          }
        }
      }
      if (monthlyBasicMinor === 0n) {
        monthlyBasicMinor = params.salaryPackage.monthlyCtcMinor;
      }

      // Compute all EARNING items first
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

        monthlyPackageGrossMinor += amt;
        resolvedPkgItems.push({
          componentId: item.componentId,
          code: comp?.code ?? 'EARNING',
          name: comp?.name ?? 'Earning Component',
          category: 'EARNING',
          isProrated: comp?.isProrated ?? true,
          monthlyAmountMinor: amt,
        });
      }

      // Next compute DEDUCTION & EMPLOYER_CONTRIBUTION items from package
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
            monthlyPackageGrossMinor > 0n
              ? monthlyPackageGrossMinor
              : params.salaryPackage.monthlyCtcMinor;
          amt = roundScaledBigInt(refGross * bps, 10000n, params.policy.roundingMode);
        } else if (item.calcType === 'STATUTORY_PLACEHOLDER') {
          const bps = BigInt(item.basisPoints ?? comp?.defaultBasisPoints ?? 0);
          amt =
            item.amountMinor ??
            roundScaledBigInt(monthlyBasicMinor * bps, 10000n, params.policy.roundingMode);
        }

        resolvedPkgItems.push({
          componentId: item.componentId,
          code: comp?.code ?? (category === 'DEDUCTION' ? 'DED' : 'ER_CONTRIB'),
          name: comp?.name ?? 'Deduction Component',
          category,
          isProrated: comp?.isProrated ?? false,
          monthlyAmountMinor: amt,
        });
      }
    }
  }

  // Pro-rate base salary if employee was not employed for the entire calendar period (mid-month join/termination)
  const isPartialEmploymentMonth =
    params.attendance.employedDaysHalf < params.attendance.periodCalendarDaysHalf;

  for (const item of resolvedPkgItems) {
    let appliedAmount = item.monthlyAmountMinor;
    let note: string | null = null;

    if (item.isProrated && isPartialEmploymentMonth && params.attendance.periodCalendarDaysHalf > 0) {
      appliedAmount = roundScaledBigInt(
        item.monthlyAmountMinor * BigInt(params.attendance.employedDaysHalf),
        BigInt(params.attendance.periodCalendarDaysHalf),
        params.policy.roundingMode,
      );
      note = `Prorated for ${params.attendance.employedDaysHalf / 2}/${params.attendance.periodCalendarDaysHalf / 2} employed days`;
    }

    const lineItem: PayrollEntryLineItem = {
      id: params.generateId(),
      payrollEntryId: params.payrollEntryId,
      componentId: item.componentId === 'pkg-base' ? null : item.componentId,
      code: item.code,
      name: item.name,
      category: item.category,
      amountMinor: appliedAmount,
      isAdjustment: false,
      notes: note,
    };

    if (item.category === 'EARNING') {
      earningItems.push(lineItem);
    } else if (item.category === 'DEDUCTION') {
      deductionItems.push(lineItem);
    } else {
      employerItems.push(lineItem);
    }
  }

  // 2) Overtime Earning Component
  if (params.attendance.overtimeMinutes > 0 && monthlyPackageGrossMinor > 0n) {
    const overtimePayMinor = roundScaledBigInt(
      monthlyPackageGrossMinor *
        2n *
        BigInt(params.attendance.overtimeMinutes) *
        BigInt(params.policy.overtimeMultiplierBps),
      BigInt(params.attendance.divisorDaysHalf) *
        BigInt(options.dailyWorkHours) *
        60n *
        10000n,
      params.policy.roundingMode,
    );
    if (overtimePayMinor > 0n) {
      earningItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: null,
        code: 'OVERTIME',
        name: 'Overtime Compensation',
        category: 'EARNING',
        amountMinor: overtimePayMinor,
        isAdjustment: false,
        notes: `${params.attendance.overtimeMinutes} mins @ ${(params.policy.overtimeMultiplierBps / 10000).toFixed(2)}x`,
      });
    }
  }

  // 3) Bonuses / Incentives (Manual EARNING adjustments)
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
    } else {
      deductionItems.push(li);
    }
  }

  // 4) Independent Attendance / Unpaid Leave / Half-Day / Late Deductions
  if (params.attendance.absentAndUnpaidLeaveHalf > 0 && monthlyPackageGrossMinor > 0n) {
    const lopMinor = roundScaledBigInt(
      monthlyPackageGrossMinor * BigInt(params.attendance.absentAndUnpaidLeaveHalf),
      BigInt(params.attendance.divisorDaysHalf),
      params.policy.roundingMode,
    );
    if (lopMinor > 0n) {
      deductionItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: null,
        code: 'LOP_ABSENCE',
        name: 'Unpaid Leave & Absence Deduction',
        category: 'DEDUCTION',
        amountMinor: lopMinor,
        isAdjustment: false,
        notes: `${params.attendance.absentDays} absent day(s), ${params.attendance.unpaidLeaveDays} unpaid leave day(s)`,
      });
    }
  }

  if (params.attendance.halfDayUnpaidCount > 0 && monthlyPackageGrossMinor > 0n) {
    const halfDedMinor = roundScaledBigInt(
      monthlyPackageGrossMinor * BigInt(params.attendance.halfDayUnpaidCount),
      BigInt(params.attendance.divisorDaysHalf),
      params.policy.roundingMode,
    );
    if (halfDedMinor > 0n) {
      deductionItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: null,
        code: 'HALF_DAY_DED',
        name: 'Half-Day Deduction',
        category: 'DEDUCTION',
        amountMinor: halfDedMinor,
        isAdjustment: false,
        notes: `${params.attendance.halfDayUnpaidCount} unpaid half-day(s)`,
      });
    }
  }

  if (params.attendance.latePenaltyHalfDays > 0 && monthlyPackageGrossMinor > 0n) {
    const lateDedMinor = roundScaledBigInt(
      monthlyPackageGrossMinor * BigInt(params.attendance.latePenaltyHalfDays),
      BigInt(params.attendance.divisorDaysHalf),
      params.policy.roundingMode,
    );
    if (lateDedMinor > 0n) {
      deductionItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: null,
        code: 'LATE_PENALTY',
        name: 'Late Arrival Policy Penalty',
        category: 'DEDUCTION',
        amountMinor: lateDedMinor,
        isAdjustment: false,
        notes: `${params.attendance.lateDays} late arrivals (${params.attendance.latePenaltyHalfDays * 0.5} day deduction)`,
      });
    }
  }

  const grossEarningsMinor = earningItems.reduce((sum, x) => sum + x.amountMinor, 0n);
  const deductionsBeforeAdvance = deductionItems.reduce((sum, x) => sum + x.amountMinor, 0n);
  let availableBeforeAdvance = grossEarningsMinor - deductionsBeforeAdvance;

  // 5) Advance Recovery (prevent duplicate deductions + guard against negative net pay from advance recovery)
  const advancePlans: AdvanceDeductionPlan[] = [];
  let advanceDeductedMinor = 0n;

  if (params.policy.autoDeductApprovedAdvances && availableBeforeAdvance > 0n) {
    for (const adv of params.eligibleAdvances) {
      if (
        (adv.status !== 'DISBURSED' && adv.status !== 'REPAYING') ||
        adv.remainingBalanceMinor <= 0n
      ) {
        continue;
      }
      if (params.alreadyDeductedAdvanceIds.has(adv.id)) {
        warnings.push(`Skipped duplicate advance deduction for ${adv.id.slice(0, 8)}.`);
        continue;
      }

      const desired =
        adv.installmentAmountMinor < adv.remainingBalanceMinor
          ? adv.installmentAmountMinor
          : adv.remainingBalanceMinor;
      const actual = desired <= availableBeforeAdvance ? desired : availableBeforeAdvance;
      if (actual <= 0n) break;

      advanceDeductedMinor += actual;
      availableBeforeAdvance -= actual;
      advancePlans.push({ advanceId: adv.id, amountMinor: actual });
      deductionItems.push({
        id: params.generateId(),
        payrollEntryId: params.payrollEntryId,
        componentId: null,
        code: 'ADV_REC',
        name: 'Salary Advance Recovery',
        category: 'DEDUCTION',
        amountMinor: actual,
        isAdjustment: true,
        notes: `ADV:${adv.id}`,
      });
    }
  }

  const totalDeductionsMinor = deductionItems.reduce((sum, x) => sum + x.amountMinor, 0n);
  const employerContribMinor = employerItems.reduce((sum, x) => sum + x.amountMinor, 0n);
  const netPayMinor = grossEarningsMinor - totalDeductionsMinor;

  if (netPayMinor < 0n) {
    warnings.push('Net payable is negative because deductions exceed gross earnings.');
  }

  return {
    salaryPackageId: params.salaryPackage?.id ?? null,
    periodDaysHalf: params.attendance.divisorDaysHalf,
    payableDaysHalf: params.attendance.payableDaysHalf,
    lopDaysHalf: params.attendance.lopDaysHalf,
    overtimeMinutes: params.attendance.overtimeMinutes,
    monthlyConfiguredEarningsMinor: monthlyPackageGrossMinor,
    grossEarningsMinor,
    totalDeductionsMinor,
    employerContribMinor,
    advanceDeductedMinor,
    netPayMinor,
    lineItems: [...earningItems, ...deductionItems, ...employerItems],
    advancePlans,
    warnings,
    attendanceSummary: params.attendance,
  };
}
