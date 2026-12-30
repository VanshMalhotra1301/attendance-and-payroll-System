import type { LocalDateString, OrgContext } from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import type {
  AdvanceRepayment,
  EmployeeAdvance,
  PayrollEntry,
  PayrollPolicy,
  PayrollRun,
  Payslip,
  SalaryComponent,
  SalaryPayment,
  SalaryStructureTemplate,
} from '../domain/payroll';

export interface PayrollRepository {
  listPolicies(ctx: OrgContext): Promise<readonly PayrollPolicy[]>;
  findPolicyById(ctx: OrgContext, policyId: string): Promise<PayrollPolicy | null>;
  findDefaultPolicy(ctx: OrgContext): Promise<PayrollPolicy | null>;
  savePolicy(ctx: OrgContext, policy: PayrollPolicy, expectedVersion?: number, tx?: TransactionScope): Promise<void>;

  listSalaryComponents(ctx: OrgContext): Promise<readonly SalaryComponent[]>;
  saveSalaryComponent(ctx: OrgContext, component: SalaryComponent, tx?: TransactionScope): Promise<void>;
  listSalaryTemplates(ctx: OrgContext): Promise<readonly SalaryStructureTemplate[]>;
  saveSalaryTemplate(ctx: OrgContext, template: SalaryStructureTemplate, tx?: TransactionScope): Promise<void>;

  listRuns(ctx: OrgContext, pagination: PaginationParams): Promise<PaginatedResult<PayrollRun>>;
  findRunById(ctx: OrgContext, runId: string, tx?: TransactionScope): Promise<PayrollRun | null>;
  findActiveRunByPeriod(ctx: OrgContext, year: number, month: number): Promise<PayrollRun | null>;
  isDateLockedByFinalizedPayroll(
    ctx: OrgContext,
    date: LocalDateString,
    employeeId?: string,
  ): Promise<boolean>;
  saveRun(ctx: OrgContext, run: PayrollRun, expectedVersion?: number, tx?: TransactionScope): Promise<void>;
  deleteRun(ctx: OrgContext, payrollRunId: string, tx?: TransactionScope): Promise<void>;

  listEntriesForRun(
    ctx: OrgContext,
    payrollRunId: string,
    tx?: TransactionScope,
  ): Promise<readonly PayrollEntry[]>;
  listEntriesForRuns(
    ctx: OrgContext,
    payrollRunIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<readonly PayrollEntry[]>;
  listEntriesForEmployee(
    ctx: OrgContext,
    employeeId: string,
    tx?: TransactionScope,
  ): Promise<readonly PayrollEntry[]>;
  findEntryById(ctx: OrgContext, entryId: string, tx?: TransactionScope): Promise<PayrollEntry | null>;
  findEntryByRunAndEmployee(
    ctx: OrgContext,
    payrollRunId: string,
    employeeId: string,
    tx?: TransactionScope,
  ): Promise<PayrollEntry | null>;
  lockEntryForPayment(ctx: OrgContext, entryId: string, tx: TransactionScope): Promise<void>;
  saveEntry(ctx: OrgContext, entry: PayrollEntry, tx?: TransactionScope): Promise<void>;
  saveEntriesForRun(ctx: OrgContext, payrollRunId: string, entries: readonly PayrollEntry[], tx?: TransactionScope): Promise<void>;
  deleteEntry(ctx: OrgContext, payrollEntryId: string, tx?: TransactionScope): Promise<void>;

  listPayslips(
    ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly year?: number; readonly month?: number },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<Payslip>>;
  findPayslipById(ctx: OrgContext, payslipId: string): Promise<Payslip | null>;
  savePayslips(ctx: OrgContext, payslips: readonly Payslip[], tx?: TransactionScope): Promise<void>;
  deletePayslipForEntry(ctx: OrgContext, payrollEntryId: string, tx?: TransactionScope): Promise<void>;
  deletePayslipsForRun(ctx: OrgContext, payrollRunId: string, tx?: TransactionScope): Promise<void>;

  listSalaryPaymentsForRun(ctx: OrgContext, payrollRunId: string, tx?: TransactionScope): Promise<readonly SalaryPayment[]>;
  listSalaryPayments(
    ctx: OrgContext,
    filter: { readonly payrollRunId?: string; readonly employeeId?: string },
    tx?: TransactionScope,
  ): Promise<readonly SalaryPayment[]>;
  listSalaryPaymentsByBatchId(
    ctx: OrgContext,
    paymentBatchId: string,
    tx?: TransactionScope,
  ): Promise<readonly SalaryPayment[]>;
  findSalaryPaymentById(ctx: OrgContext, paymentId: string, tx?: TransactionScope): Promise<SalaryPayment | null>;
  findSalaryPaymentByIdempotencyKey(ctx: OrgContext, idempotencyKey: string, tx?: TransactionScope): Promise<SalaryPayment | null>;
  saveSalaryPayment(ctx: OrgContext, payment: SalaryPayment, expectedVersion?: number, tx?: TransactionScope): Promise<void>;
  deleteSalaryPayment(ctx: OrgContext, paymentId: string, tx?: TransactionScope): Promise<void>;
  deleteSalaryPaymentsForEntry(ctx: OrgContext, payrollEntryId: string, tx?: TransactionScope): Promise<void>;
  deleteSalaryPaymentsForRun(ctx: OrgContext, payrollRunId: string, tx?: TransactionScope): Promise<void>;

  listAdvances(
    ctx: OrgContext,
    filter: { readonly employeeId?: string },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<EmployeeAdvance>>;
  findAdvanceById(
    ctx: OrgContext,
    advanceId: string,
    tx?: TransactionScope,
  ): Promise<EmployeeAdvance | null>;
  listAdvancesByIds(
    ctx: OrgContext,
    advanceIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<readonly EmployeeAdvance[]>;
  saveAdvance(
    ctx: OrgContext,
    advance: EmployeeAdvance,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void>;
  deleteAdvance(ctx: OrgContext, advanceId: string, tx?: TransactionScope): Promise<void>;
  listAdvanceRepayments(ctx: OrgContext, advanceId: string, tx?: TransactionScope): Promise<readonly AdvanceRepayment[]>;
  listAdvanceRepaymentsForEntry(ctx: OrgContext, payrollEntryId: string): Promise<readonly AdvanceRepayment[]>;
  listAdvanceRepaymentsForEntries(
    ctx: OrgContext,
    payrollEntryIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<readonly AdvanceRepayment[]>;
  appendAdvanceRepayment(ctx: OrgContext, repayment: AdvanceRepayment, tx?: TransactionScope): Promise<void>;
  deleteAdvanceRepaymentsForEntries(
    ctx: OrgContext,
    payrollEntryIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<void>;
}
