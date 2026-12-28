import { z } from 'zod';
import {
  BasisPointsSchema,
  CurrencyCodeSchema,
  LocalDateSchema,
  MoneyMinorSchema,
  NonNegativeMoneyMinorSchema,
  UuidSchema,
} from './common';
import { SalaryCalcTypeSchema } from './employee';

export const ProrationBasisSchema = z.enum(['FIXED_30_DAYS']);
export const RoundingModeSchema = z.enum(['HALF_UP', 'BANKERS', 'FLOOR', 'CEILING']);
export const SalaryComponentCategorySchema = z.enum([
  'EARNING',
  'DEDUCTION',
  'EMPLOYER_CONTRIBUTION',
]);
export const PayrollRunStatusSchema = z.enum([
  'DRAFT',
  'CALCULATED',
  'UNDER_REVIEW',
  'APPROVED',
  'FINALIZED',
  'PAID',
  'VOIDED',
]);
export const PaymentSettlementStatusSchema = z.enum(['PENDING', 'PARTIAL', 'PAID']);
export const SalaryPaymentStatusSchema = z.enum([
  'PENDING',
  'PROCESSING',
  'PAID',
  'FAILED',
  'REVERSED',
]);
export const PaymentMethodSchema = z.enum([
  'BANK_TRANSFER',
  'UPI',
  'ACH',
  'NEFT_RTGS',
  'CHEQUE',
  'CASH',
  'OTHER',
]);
export const AdvanceStatusSchema = z.enum([
  'ISSUED',
  'OUTSTANDING',
  'PARTIALLY_RECOVERED',
  'DEDUCTED',
]);

export const CreatePayrollPolicySchema = z.object({
  name: z.string().trim().min(2).max(140),
  payCycleAnchorDay: z.number().int().min(1).max(28).default(1),
  paydayOffsetDays: z.number().int().min(0).max(31).default(5),
  prorationBasis: ProrationBasisSchema.default('FIXED_30_DAYS'),
  roundingMode: RoundingModeSchema.default('HALF_UP'),
  countHolidaysAsPayable: z.boolean().default(false),
  countPaidLeaveAsPayable: z.boolean().default(true),
  countWeeklyOffsAsPayable: z.boolean().default(false),
  autoDeductApprovedAdvances: z.boolean().default(true),
  unmarkedDaysAsPresent: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  effectiveFrom: LocalDateSchema,
});
export type CreatePayrollPolicyRequest = z.infer<typeof CreatePayrollPolicySchema>;

export const UpdatePayrollPolicySchema = CreatePayrollPolicySchema.partial().extend({
  expectedVersion: z.number().int().min(1),
});
export type UpdatePayrollPolicyRequest = z.infer<typeof UpdatePayrollPolicySchema>;

export const CreateSalaryComponentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: SalaryComponentCategorySchema,
  calcType: SalaryCalcTypeSchema.default('FIXED'),
  defaultBasisPoints: BasisPointsSchema.optional(),
  isProrated: z.boolean().default(true),
  isTaxable: z.boolean().default(true),
  displayOrder: z.number().int().min(0).max(1000).default(0),
});
export type CreateSalaryComponentRequest = z.infer<typeof CreateSalaryComponentSchema>;

export const CreatePayrollRunSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  policyId: UuidSchema.optional(),
  currency: CurrencyCodeSchema.optional(),
  autoCalculate: z.boolean().default(true),
  idempotencyKey: z.string().trim().max(128).optional(),
});
export type CreatePayrollRunRequest = z.infer<typeof CreatePayrollRunSchema>;

export const PayrollTransitionSchema = z.object({
  expectedVersion: z.number().int().min(1),
  acknowledgeWarnings: z.boolean().optional(),
  voidReason: z.string().trim().min(5).max(500).optional(),
});
export type PayrollTransitionRequest = z.infer<typeof PayrollTransitionSchema>;

export const AdjustPayrollEntrySchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: z.enum(['EARNING', 'DEDUCTION']),
  amountMinor: MoneyMinorSchema.refine((v) => v > 0, {
    message: 'Adjustment amount must be greater than zero.',
  }),
  notes: z.string().trim().max(300).optional(),
});
export type AdjustPayrollEntryRequest = z.infer<typeof AdjustPayrollEntrySchema>;

export const RecordSalaryPaymentSchema = z.object({
  payrollEntryId: UuidSchema,
  amountMinor: NonNegativeMoneyMinorSchema.min(1, {
    message: 'Payment amount must be greater than zero.',
  }),
  paymentDate: LocalDateSchema,
  paymentMethod: PaymentMethodSchema,
  referenceNumber: z.string().trim().max(120).optional(),
  remarks: z.string().trim().max(500).optional(),
  paidAt: z.string().datetime().optional(),
  idempotencyKey: z.string().trim().max(128).optional(),
});
export type RecordSalaryPaymentRequest = z.infer<typeof RecordSalaryPaymentSchema>;

export const CreateEmployeeAdvanceSchema = z.object({
  employeeId: UuidSchema,
  amountMinor: NonNegativeMoneyMinorSchema.min(100, {
    message: 'Advance amount must be at least 1.00.',
  }),
  advanceDate: LocalDateSchema,
  paymentMethod: PaymentMethodSchema,
  referenceNumber: z.string().trim().max(120).optional(),
  remarks: z.string().trim().max(500).optional(),
  currency: CurrencyCodeSchema.optional(),
});
export type CreateEmployeeAdvanceRequest = z.infer<typeof CreateEmployeeAdvanceSchema>;

export interface PayrollPolicyDto {
  id: string;
  name: string;
  payCycleAnchorDay: number;
  paydayOffsetDays: number;
  prorationBasis: z.infer<typeof ProrationBasisSchema>;
  roundingMode: z.infer<typeof RoundingModeSchema>;
  countHolidaysAsPayable: boolean;
  countPaidLeaveAsPayable: boolean;
  countWeeklyOffsAsPayable: boolean;
  autoDeductApprovedAdvances: boolean;
  unmarkedDaysAsPresent: boolean;
  isDefault: boolean;
  isActive: boolean;
  effectiveFrom: string;
  version: number;
}

export interface SalaryComponentDto {
  id: string;
  code: string;
  name: string;
  category: z.infer<typeof SalaryComponentCategorySchema>;
  calcType: z.infer<typeof SalaryCalcTypeSchema>;
  defaultBasisPoints: number | null;
  isProrated: boolean;
  isTaxable: boolean;
  displayOrder: number;
  isActive: boolean;
}

export interface PayrollEntryLineItemDto {
  id: string;
  componentId: string | null;
  code: string;
  name: string;
  category: z.infer<typeof SalaryComponentCategorySchema>;
  amountMinor: number;
  isAdjustment: boolean;
  notes: string | null;
}

export interface PayrollEntryDto {
  id: string;
  payrollRunId: string;
  employeeId: string;
  employeeCode?: string;
  employeeName?: string;
  salaryPackageId: string | null;
  monthlySalaryMinor: number;
  dailySalaryMinor: number;
  periodDaysHalf: number;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidayDays: number;
  payableDaysHalf: number;
  lopDaysHalf: number;
  attendanceSalaryMinor: number;
  bonusMinor: number;
  grossEarningsMinor: number;
  totalDeductionsMinor: number;
  employerContribMinor: number;
  advanceDeductedMinor: number;
  otherDeductionsMinor: number;
  netPayMinor: number;
  paidAmountMinor: number;
  remainingAmountMinor: number;
  paymentStatus: z.infer<typeof PaymentSettlementStatusSchema>;
  warnings: readonly string[];
  lineItems: readonly PayrollEntryLineItemDto[];
}

export interface PayrollRunDto {
  id: string;
  policyId: string;
  policyName?: string;
  year: number;
  month: number;
  periodStart: string;
  periodEnd: string;
  currency: string;
  status: z.infer<typeof PayrollRunStatusSchema>;
  paymentStatus: z.infer<typeof PaymentSettlementStatusSchema>;
  employeeCount: number;
  totalGrossMinor: number;
  totalDeductionsMinor: number;
  totalNetMinor: number;
  paidAmountMinor: number;
  remainingAmountMinor: number;
  finalizedAt: string | null;
  paidAt: string | null;
  voidReason?: string | null;
  version: number;
  createdAt: string;
}

export interface PayslipDto {
  id: string;
  payrollRunId: string;
  payrollEntryId: string;
  employeeId: string;
  employeeCode?: string;
  employeeName?: string;
  year: number;
  month: number;
  payslipNumber: string;
  currency: string;
  grossEarningsMinor: number;
  totalDeductionsMinor: number;
  netPayMinor: number;
  paidAmountMinor?: number;
  remainingAmountMinor?: number;
  paymentStatus?: z.infer<typeof PaymentSettlementStatusSchema>;
  issuedAt: string;
  snapshot: Record<string, unknown>;
}

export interface SalaryPaymentDto {
  id: string;
  payrollRunId: string;
  payrollEntryId: string;
  employeeId: string;
  employeeCode?: string;
  employeeName?: string;
  year: number;
  month: number;
  period: string;
  currency: string;
  amountMinor: number;
  paymentDate: string;
  paymentMethod: z.infer<typeof PaymentMethodSchema>;
  status: z.infer<typeof SalaryPaymentStatusSchema>;
  referenceNumber: string | null;
  remarks: string | null;
  paidAt: string | null;
  version: number;
}

export interface EmployeeAdvanceDto {
  id: string;
  employeeId: string;
  employeeCode?: string;
  employeeName?: string;
  currency: string;
  principalAmountMinor: number;
  remainingBalanceMinor: number;
  recoveredAmountMinor: number;
  advanceDate: string;
  applicableYear: number;
  applicableMonth: number;
  applicablePeriod: string;
  paymentMethod: z.infer<typeof PaymentMethodSchema>;
  referenceNumber: string | null;
  remarks: string | null;
  status: z.infer<typeof AdvanceStatusSchema>;
  deductedAt: string | null;
  version: number;
  createdAt: string;
}

export interface PayrollRunDetailDto {
  run: PayrollRunDto;
  entries: PayrollEntryDto[];
  payments: SalaryPaymentDto[];
}
