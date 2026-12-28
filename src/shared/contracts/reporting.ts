import { z } from 'zod';
import { LocalDateSchema, UuidSchema } from './common';

export const ReportTypeSchema = z.enum([
  'DAILY_MONTHLY_ATTENDANCE',
  'EMPLOYEE_ATTENDANCE',
  'EMPLOYEE_DIRECTORY',
  'MONTHLY_PAYROLL',
  'SALARY_PAYMENTS',
  'SALARY_LEDGER',
  'ADVANCES',
  'LEAVE_SUMMARY',
  'SALARY_HISTORY',
]);
export type ReportType = z.infer<typeof ReportTypeSchema>;

export const ExportFormatSchema = z.enum(['csv', 'xlsx', 'pdf']);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;

export const AnalyticsQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  asOfDate: LocalDateSchema.optional(),
});
export type AnalyticsQuery = z.infer<typeof AnalyticsQuerySchema>;

export const ReportQuerySchema = z.object({
  fromDate: LocalDateSchema.optional(),
  toDate: LocalDateSchema.optional(),
  employeeId: UuidSchema.optional(),
  search: z.string().trim().max(120).optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ReportQuery = z.infer<typeof ReportQuerySchema>;

export interface AttendanceTrendPointDto {
  date: string;
  label: string;
  present: number;
  halfDay: number;
  absent: number;
  leave: number;
  holiday: number;
}

export interface PayrollTrendPointDto {
  period: string;
  year: number;
  month: number;
  status: string;
  grossMajor: number;
  deductionsMajor: number;
  netPayMajor: number;
  paidMajor: number;
  employeeCount: number;
}

export interface EmployeeAttendanceOverviewRowDto {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  departmentName: string;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  leaveDays: number;
  holidayDays: number;
  payableDays: number;
  attendancePct: number;
}

export interface EmployeePayableSummaryRowDto {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  monthlySalaryMinor: number;
  dailySalaryMinor: number;
  payableDays: number;
  attendanceSalaryMinor: number;
  bonusMinor: number;
  advanceDeductedMinor: number;
  otherDeductionsMinor: number;
  netPayMinor: number;
  paidMinor: number;
  remainingMinor: number;
  paymentStatus: string;
}

export interface EmployeeOutstandingSummaryRowDto {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  finalizedMonthsCount: number;
  unpaidMonthsCount: number;
  totalPayableMinor: number;
  totalPaidMinor: number;
  totalOutstandingMinor: number;
  latestPaymentDate: string | null;
  oldestUnpaidPeriod: string | null;
  isOverdue: boolean;
  overallStatus: 'PENDING' | 'PARTIAL' | 'PAID' | 'NO_FINALIZED_PAYROLL';
}

export interface AdminAnalyticsDto {
  organisationName: string;
  currency: string;
  timezone: string;
  year: number;
  month: number;
  asOfDate: string;
  canViewPayrollMetrics: boolean;
  kpis: {
    totalEmployees: number;
    activeEmployees: number;
    invitedEmployees: number;
    suspendedEmployees: number;
    presentCount: number;
    halfDayCount: number;
    absentCount: number;
    onLeaveCount: number;
    totalPresentDaysThisMonth: number;
    monthlyAttendancePct: number;
    monthlyPayrollExpenseMinor: number | null;
    totalPayableSalaryMinor: number | null;
    totalPaidSalaryMinor: number | null;
    monthlyPayrollStatus: string;
    pendingSalaryPaymentsMinor: number | null;
    pendingSalaryPaymentsCount: number | null;
    accumulatedPayableSalaryMinor: number | null;
    accumulatedPaidSalaryMinor: number | null;
    accumulatedOutstandingSalaryMinor: number | null;
    overdueSalaryEmployeesCount: number | null;
    activeAdvancesOutstandingMinor: number | null;
    pendingApprovalsCount: number;
  };
  attendanceTrends: AttendanceTrendPointDto[];
  payrollTrends: PayrollTrendPointDto[];
  employeeAttendanceSummary: EmployeeAttendanceOverviewRowDto[];
  employeePayableSummary: EmployeePayableSummaryRowDto[];
  employeeOutstandingSummary: EmployeeOutstandingSummaryRowDto[];
  departmentHeadcounts: Array<{ department: string; count: number }>;
  recentActivity: Array<{
    id: string;
    module: string;
    action: string;
    entityType: string;
    entityId: string | null;
    actorRole: string;
    occurredAt: string;
  }>;
}

export interface ReportColumnDto {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export type ReportCellValue = string | number | boolean | null;

export interface ReportRowDto {
  id: string;
  cells: Record<string, ReportCellValue>;
}

export interface ReportSummaryMetricDto {
  label: string;
  value: string;
}

export interface ReportChartPointDto {
  label: string;
  primary: number;
  secondary?: number;
}

export interface ReportTableResultDto {
  reportType: ReportType;
  title: string;
  description: string;
  organisationName: string;
  currency: string;
  generatedAtUtc: string;
  appliedFilters: {
    fromDate: string | null;
    toDate: string | null;
    employeeId: string | null;
    search: string | null;
    year: number | null;
    month: number | null;
  };
  columns: ReportColumnDto[];
  rows: ReportRowDto[];
  summary: ReportSummaryMetricDto[];
  chartTitle: string;
  chartPrimaryLabel: string;
  chartSecondaryLabel?: string;
  chartSeries: ReportChartPointDto[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}
