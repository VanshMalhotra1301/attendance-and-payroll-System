import type { LocalDateString } from '@shared/kernel';

export type SalaryCalcType = 'FIXED' | 'PERCENT_OF_BASIC' | 'PERCENT_OF_GROSS' | 'STATUTORY_PLACEHOLDER';
export type ProrationBasis = 'FIXED_30_DAYS';
export type RoundingMode = 'HALF_UP' | 'BANKERS' | 'FLOOR' | 'CEILING';
export type SalaryComponentCategory = 'EARNING' | 'DEDUCTION' | 'EMPLOYER_CONTRIBUTION';
export type PayrollRunStatus =
  | 'DRAFT'
  | 'CALCULATED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'FINALIZED'
  | 'PAID'
  | 'VOIDED';
export type SalaryPaymentStatus = 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED' | 'REVERSED';
export type PaymentSettlementStatus = 'PENDING' | 'PARTIAL' | 'PAID';
export type PaymentAllocationMode = 'SINGLE' | 'OLDEST_FIRST' | 'MANUAL';
export type PaymentMethod = 'BANK_TRANSFER' | 'UPI' | 'ACH' | 'NEFT_RTGS' | 'CHEQUE' | 'CASH' | 'OTHER';
export type AdvanceStatus = 'ISSUED' | 'OUTSTANDING' | 'PARTIALLY_RECOVERED' | 'DEDUCTED';

export interface PayrollPolicy {
  readonly id: string;
  readonly name: string;
  readonly payCycleAnchorDay: number;
  readonly paydayOffsetDays: number;
  readonly prorationBasis: ProrationBasis;
  readonly roundingMode: RoundingMode;
  readonly countHolidaysAsPayable: boolean;
  readonly countPaidLeaveAsPayable: boolean;
  readonly countWeeklyOffsAsPayable: boolean;
  readonly autoDeductApprovedAdvances: boolean;
  readonly statutoryConfigJson: Record<string, unknown>;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly effectiveFrom: LocalDateString;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SalaryComponent {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: SalaryComponentCategory;
  readonly calcType: SalaryCalcType;
  readonly defaultBasisPoints: number | null;
  readonly isProrated: boolean;
  readonly isTaxable: boolean;
  readonly displayOrder: number;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SalaryStructureTemplateItem {
  readonly id: string;
  readonly templateId: string;
  readonly componentId: string;
  readonly calcTypeOverride: SalaryCalcType | null;
  readonly amountMinor: bigint | null;
  readonly basisPoints: number | null;
  readonly sortOrder: number;
}

export interface SalaryStructureTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly isActive: boolean;
  readonly items: readonly SalaryStructureTemplateItem[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PayrollRun {
  readonly id: string;
  readonly policyId: string;
  readonly year: number;
  readonly month: number;
  readonly periodStart: LocalDateString;
  readonly periodEnd: LocalDateString;
  readonly currency: string;
  readonly status: PayrollRunStatus;
  readonly employeeCount: number;
  readonly totalGrossMinor: bigint;
  readonly totalDeductionsMinor: bigint;
  readonly totalNetMinor: bigint;
  readonly finalizedAt: Date | null;
  readonly finalizedByUserId: string | null;
  readonly paidAt: Date | null;
  readonly voidReason: string | null;
  readonly version: number;
  readonly createdByUserId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PayrollEntryLineItem {
  readonly id: string;
  readonly payrollEntryId: string;
  readonly componentId: string | null;
  readonly code: string;
  readonly name: string;
  readonly category: SalaryComponentCategory;
  readonly amountMinor: bigint;
  readonly isAdjustment: boolean;
  readonly notes: string | null;
}

export interface PayrollEntry {
  readonly id: string;
  readonly payrollRunId: string;
  readonly employeeId: string;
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
  readonly warningsJson: readonly string[] | null;
  readonly status?: PayrollRunStatus;
  readonly finalizedAt?: Date | null;
  readonly finalizedByUserId?: string | null;
  readonly lineItems: readonly PayrollEntryLineItem[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface Payslip {
  readonly id: string;
  readonly payrollRunId: string;
  readonly payrollEntryId: string;
  readonly employeeId: string;
  readonly year: number;
  readonly month: number;
  readonly payslipNumber: string;
  readonly currency: string;
  readonly grossEarningsMinor: bigint;
  readonly totalDeductionsMinor: bigint;
  readonly netPayMinor: bigint;
  readonly snapshotJson: Record<string, unknown>;
  readonly issuedAt: Date;
}

export interface SalaryPayment {
  readonly id: string;
  readonly payrollRunId: string;
  readonly payrollEntryId: string;
  readonly employeeId: string;
  readonly currency: string;
  readonly amountMinor: bigint;
  readonly paymentDate: LocalDateString;
  readonly paymentMethod: PaymentMethod;
  readonly allocationMode?: PaymentAllocationMode;
  readonly paymentBatchId?: string | null;
  readonly status: SalaryPaymentStatus;
  readonly referenceNumber: string | null;
  readonly remarks: string | null;
  readonly paidAt: Date | null;
  readonly failureReason: string | null;
  readonly processedByUserId: string | null;
  readonly idempotencyKey?: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface EmployeeAdvance {
  readonly id: string;
  readonly employeeId: string;
  readonly currency: string;
  readonly principalAmountMinor: bigint;
  readonly remainingBalanceMinor: bigint;
  readonly advanceDate: LocalDateString;
  readonly applicableYear: number;
  readonly applicableMonth: number;
  readonly paymentMethod: PaymentMethod;
  readonly referenceNumber: string | null;
  readonly remarks: string | null;
  readonly status: AdvanceStatus;
  readonly issuedByUserId: string | null;
  readonly deductedAt: Date | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export function formatYearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function advanceYearMonth(year: number, month: number): { year: number; month: number } {
  if (month >= 12) return { year: year + 1, month: 1 };
  return { year, month: month + 1 };
}

export function compareYearMonth(aYear: number, aMonth: number, bYear: number, bMonth: number): number {
  return (aYear * 12 + aMonth) - (bYear * 12 + bMonth);
}

export function parseYearMonthFromLocalDate(date: LocalDateString): { year: number; month: number } {
  const [y, m] = date.split('-');
  return { year: Number(y), month: Number(m) };
}

export interface AdvanceRepayment {
  readonly id: string;
  readonly advanceId: string;
  readonly employeeId: string;
  readonly payrollEntryId: string | null;
  readonly currency: string;
  readonly amountMinor: bigint;
  readonly repaidAt: Date;
  readonly notes: string | null;
}

const VALID_PAYROLL_TRANSITIONS: Readonly<Record<PayrollRunStatus, readonly PayrollRunStatus[]>> = {
  DRAFT: ['CALCULATED', 'VOIDED'],
  CALCULATED: ['CALCULATED', 'UNDER_REVIEW', 'APPROVED', 'VOIDED'],
  UNDER_REVIEW: ['CALCULATED', 'APPROVED', 'VOIDED'],
  APPROVED: ['UNDER_REVIEW', 'FINALIZED', 'VOIDED'],
  FINALIZED: ['PAID'],
  PAID: [],
  VOIDED: [],
};

export function canTransitionPayrollRun(from: PayrollRunStatus, to: PayrollRunStatus): boolean {
  return VALID_PAYROLL_TRANSITIONS[from].includes(to);
}

/**
 * Derive payroll payment status cleanly from finalized net payable and paid payment totals.
 */
export function derivePaymentSettlementStatus(
  netPayMinor: bigint,
  paidAmountMinor: bigint,
  isFinalized: boolean,
): PaymentSettlementStatus {
  if (!isFinalized) return 'PENDING';
  if (netPayMinor <= 0n) return 'PAID';
  if (paidAmountMinor <= 0n) return 'PENDING';
  if (paidAmountMinor < netPayMinor) return 'PARTIAL';
  return 'PAID';
}

export function isPayrollEntryFinalized(
  entry: { readonly status?: PayrollRunStatus; readonly finalizedAt?: Date | null },
  run?: { readonly status: PayrollRunStatus },
): boolean {
  const effectiveStatus = entry.status ?? run?.status ?? 'CALCULATED';
  return (
    effectiveStatus === 'FINALIZED' ||
    effectiveStatus === 'PAID' ||
    entry.finalizedAt != null
  );
}

export interface UnpaidLedgerAllocationCandidate {
  readonly payrollEntryId: string;
  readonly payrollRunId: string;
  readonly year: number;
  readonly month: number;
  readonly remainingAmountMinor: bigint;
}

export interface ComputedPaymentAllocation {
  readonly payrollEntryId: string;
  readonly payrollRunId: string;
  readonly year: number;
  readonly month: number;
  readonly amountMinor: bigint;
  readonly remainingBeforeMinor: bigint;
  readonly remainingAfterMinor: bigint;
}

/**
 * Deterministically allocate a payment across unpaid finalized payroll months
 * starting from the oldest outstanding month first (FIFO).
 */
export function allocatePaymentOldestFirst(
  candidates: readonly UnpaidLedgerAllocationCandidate[],
  paymentAmountMinor: bigint,
): readonly ComputedPaymentAllocation[] {
  if (paymentAmountMinor <= 0n) return [];
  const sorted = [...candidates]
    .filter((c) => c.remainingAmountMinor > 0n)
    .sort((a, b) => compareYearMonth(a.year, a.month, b.year, b.month));

  let remainingToAllocate = paymentAmountMinor;
  const result: ComputedPaymentAllocation[] = [];

  for (const candidate of sorted) {
    if (remainingToAllocate <= 0n) break;
    const alloc =
      remainingToAllocate >= candidate.remainingAmountMinor
        ? candidate.remainingAmountMinor
        : remainingToAllocate;
    result.push({
      payrollEntryId: candidate.payrollEntryId,
      payrollRunId: candidate.payrollRunId,
      year: candidate.year,
      month: candidate.month,
      amountMinor: alloc,
      remainingBeforeMinor: candidate.remainingAmountMinor,
      remainingAfterMinor: candidate.remainingAmountMinor - alloc,
    });
    remainingToAllocate -= alloc;
  }

  return result;
}
