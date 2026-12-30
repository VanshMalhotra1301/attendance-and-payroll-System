import { AppError, type LocalDateString, type OrgContext } from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type TransactionScope,
} from '@shared/persistence';
import {
  isPayrollEntryFinalized,
  type AdvanceRepayment,
  type EmployeeAdvance,
  type PayrollEntry,
  type PayrollPolicy,
  type PayrollRun,
  type Payslip,
  type SalaryComponent,
  type SalaryPayment,
  type SalaryStructureTemplate,
} from '@modules/payroll/domain/payroll';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import { assertExpectedVersion, type InMemoryDatabaseSnapshot } from './memory-store';

export class InMemoryPayrollRepository implements PayrollRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async listPolicies(_ctx: OrgContext): Promise<readonly PayrollPolicy[]> {
    return Array.from(this.store.payrollPolicies.values()).map((p) => structuredClone(p));
  }

  async findPolicyById(_ctx: OrgContext, policyId: string): Promise<PayrollPolicy | null> {
    const found = this.store.payrollPolicies.get(policyId);
    return found ? structuredClone(found) : null;
  }

  async findDefaultPolicy(_ctx: OrgContext): Promise<PayrollPolicy | null> {
    const found = Array.from(this.store.payrollPolicies.values()).find(
      (p) => p.isDefault && p.isActive,
    );
    return found ? structuredClone(found) : null;
  }

  async savePolicy(_ctx: OrgContext, policy: PayrollPolicy, expectedVersion?: number): Promise<void> {
    const existing = this.store.payrollPolicies.get(policy.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'PayrollPolicy');
    }
    this.store.payrollPolicies.set(policy.id, structuredClone(policy));
  }

  async listSalaryComponents(_ctx: OrgContext): Promise<readonly SalaryComponent[]> {
    return Array.from(this.store.salaryComponents.values())
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((c) => structuredClone(c));
  }

  async saveSalaryComponent(_ctx: OrgContext, component: SalaryComponent): Promise<void> {
    this.store.salaryComponents.set(component.id, structuredClone(component));
  }

  async listSalaryTemplates(_ctx: OrgContext): Promise<readonly SalaryStructureTemplate[]> {
    return Array.from(this.store.salaryTemplates.values()).map((t) => structuredClone(t));
  }

  async saveSalaryTemplate(_ctx: OrgContext, template: SalaryStructureTemplate): Promise<void> {
    this.store.salaryTemplates.set(template.id, structuredClone(template));
  }

  async listRuns(_ctx: OrgContext, pagination: PaginationParams): Promise<PaginatedResult<PayrollRun>> {
    const filtered = Array.from(this.store.payrollRuns.values()).sort(
      (a, b) => b.year - a.year || b.month - a.month,
    );

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((r) => structuredClone(r)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRunById(_ctx: OrgContext, runId: string): Promise<PayrollRun | null> {
    const found = this.store.payrollRuns.get(runId);
    return found ? structuredClone(found) : null;
  }

  async findActiveRunByPeriod(
    _ctx: OrgContext,
    year: number,
    month: number,
  ): Promise<PayrollRun | null> {
    const found = Array.from(this.store.payrollRuns.values()).find(
      (r) => r.year === year && r.month === month && r.status !== 'VOIDED',
    );
    return found ? structuredClone(found) : null;
  }

  async isDateLockedByFinalizedPayroll(
    _ctx: OrgContext,
    date: LocalDateString,
    employeeId?: string,
  ): Promise<boolean> {
    const matchingRuns = Array.from(this.store.payrollRuns.values()).filter(
      (r) => r.status !== 'VOIDED' && r.periodStart <= date && r.periodEnd >= date,
    );
    if (matchingRuns.length === 0) return false;

    if (!employeeId) {
      return matchingRuns.some((r) => r.status === 'FINALIZED' || r.status === 'PAID');
    }

    return matchingRuns.some((r) => {
      const empEntry = Array.from(this.store.payrollEntries.values()).find(
        (e) => e.payrollRunId === r.id && e.employeeId === employeeId,
      );
      return Boolean(empEntry && isPayrollEntryFinalized(empEntry, r));
    });
  }

  async saveRun(_ctx: OrgContext, run: PayrollRun, expectedVersion?: number): Promise<void> {
    const existing = this.store.payrollRuns.get(run.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'PayrollRun');
    }
    if (run.status !== 'VOIDED') {
      const dup = Array.from(this.store.payrollRuns.values()).find(
        (r) => r.year === run.year && r.month === run.month && r.status !== 'VOIDED' && r.id !== run.id,
      );
      if (dup) {
        throw new AppError(
          'CONFLICT',
          `An active payroll run already exists for ${run.year}-${String(run.month).padStart(2, '0')}.`,
        );
      }
    }
    this.store.payrollRuns.set(run.id, structuredClone(run));
  }

  async deleteRun(_ctx: OrgContext, payrollRunId: string): Promise<void> {
    this.store.payrollRuns.delete(payrollRunId);
  }

  async listEntriesForRun(_ctx: OrgContext, payrollRunId: string): Promise<readonly PayrollEntry[]> {
    return Array.from(this.store.payrollEntries.values())
      .filter((e) => e.payrollRunId === payrollRunId)
      .map((e) => structuredClone(e));
  }

  async listEntriesForRuns(
    _ctx: OrgContext,
    payrollRunIds: readonly string[],
  ): Promise<readonly PayrollEntry[]> {
    if (payrollRunIds.length === 0) return [];
    const runSet = new Set(payrollRunIds);
    return Array.from(this.store.payrollEntries.values())
      .filter((e) => runSet.has(e.payrollRunId))
      .map((e) => structuredClone(e));
  }

  async listEntriesForEmployee(_ctx: OrgContext, employeeId: string): Promise<readonly PayrollEntry[]> {
    return Array.from(this.store.payrollEntries.values())
      .filter((e) => e.employeeId === employeeId)
      .map((e) => structuredClone(e));
  }

  async findEntryById(_ctx: OrgContext, entryId: string): Promise<PayrollEntry | null> {
    const found = this.store.payrollEntries.get(entryId);
    return found ? structuredClone(found) : null;
  }

  async findEntryByRunAndEmployee(
    _ctx: OrgContext,
    payrollRunId: string,
    employeeId: string,
  ): Promise<PayrollEntry | null> {
    const found = Array.from(this.store.payrollEntries.values()).find(
      (e) => e.payrollRunId === payrollRunId && e.employeeId === employeeId,
    );
    return found ? structuredClone(found) : null;
  }

  async lockEntryForPayment(_ctx: OrgContext, _entryId: string, _tx: TransactionScope): Promise<void> {
    // In-memory mock repository is single-process ordered
  }

  async saveEntry(_ctx: OrgContext, entry: PayrollEntry): Promise<void> {
    this.store.payrollEntries.set(entry.id, structuredClone(entry));
  }

  async deleteEntry(_ctx: OrgContext, payrollEntryId: string): Promise<void> {
    this.store.payrollEntries.delete(payrollEntryId);
  }

  async saveEntriesForRun(
    _ctx: OrgContext,
    payrollRunId: string,
    entries: readonly PayrollEntry[],
  ): Promise<void> {
    for (const [id, existing] of this.store.payrollEntries.entries()) {
      if (existing.payrollRunId === payrollRunId) {
        this.store.payrollEntries.delete(id);
      }
    }
    for (const entry of entries) {
      this.store.payrollEntries.set(entry.id, structuredClone(entry));
    }
  }

  async listPayslips(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly year?: number; readonly month?: number },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<Payslip>> {
    const filtered = Array.from(this.store.payslips.values())
      .filter((p) => (filter.employeeId ? p.employeeId === filter.employeeId : true))
      .filter((p) => (filter.year ? p.year === filter.year : true))
      .filter((p) => (filter.month ? p.month === filter.month : true))
      .sort((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime());

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((p) => structuredClone(p)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findPayslipById(_ctx: OrgContext, payslipId: string): Promise<Payslip | null> {
    const found = this.store.payslips.get(payslipId);
    return found ? structuredClone(found) : null;
  }

  async savePayslips(_ctx: OrgContext, payslips: readonly Payslip[]): Promise<void> {
    for (const slip of payslips) {
      const dup = Array.from(this.store.payslips.values()).find(
        (p) => p.payrollEntryId === slip.payrollEntryId && p.id !== slip.id,
      );
      if (dup) {
        throw new AppError(
          'CONFLICT',
          `Payslip already issued for payroll entry ${slip.payrollEntryId}.`,
        );
      }
      this.store.payslips.set(slip.id, structuredClone(slip));
    }
  }

  async deletePayslipForEntry(_ctx: OrgContext, payrollEntryId: string): Promise<void> {
    for (const [id, slip] of this.store.payslips.entries()) {
      if (slip.payrollEntryId === payrollEntryId) {
        this.store.payslips.delete(id);
      }
    }
  }

  async deletePayslipsForRun(_ctx: OrgContext, payrollRunId: string): Promise<void> {
    for (const [id, slip] of this.store.payslips.entries()) {
      if (slip.payrollRunId === payrollRunId) {
        this.store.payslips.delete(id);
      }
    }
  }

  async listSalaryPaymentsForRun(_ctx: OrgContext, payrollRunId: string): Promise<readonly SalaryPayment[]> {
    return Array.from(this.store.salaryPayments.values())
      .filter((p) => p.payrollRunId === payrollRunId)
      .map((p) => structuredClone(p));
  }

  async listSalaryPayments(
    _ctx: OrgContext,
    filter: { readonly payrollRunId?: string; readonly employeeId?: string },
  ): Promise<readonly SalaryPayment[]> {
    return Array.from(this.store.salaryPayments.values())
      .filter((p) => (filter.payrollRunId ? p.payrollRunId === filter.payrollRunId : true))
      .filter((p) => (filter.employeeId ? p.employeeId === filter.employeeId : true))
      .sort(
        (a, b) =>
          b.paymentDate.localeCompare(a.paymentDate) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )
      .map((p) => structuredClone(p));
  }

  async listSalaryPaymentsByBatchId(
    _ctx: OrgContext,
    paymentBatchId: string,
  ): Promise<readonly SalaryPayment[]> {
    return Array.from(this.store.salaryPayments.values())
      .filter((p) => p.paymentBatchId === paymentBatchId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((p) => structuredClone(p));
  }

  async findSalaryPaymentById(
    _ctx: OrgContext,
    paymentId: string,
  ): Promise<SalaryPayment | null> {
    const found = this.store.salaryPayments.get(paymentId);
    return found ? structuredClone(found) : null;
  }

  async findSalaryPaymentByIdempotencyKey(
    _ctx: OrgContext,
    idempotencyKey: string,
  ): Promise<SalaryPayment | null> {
    const found = Array.from(this.store.salaryPayments.values()).find(
      (p) => p.idempotencyKey === idempotencyKey,
    );
    return found ? structuredClone(found) : null;
  }

  async saveSalaryPayment(
    _ctx: OrgContext,
    payment: SalaryPayment,
    expectedVersion?: number,
  ): Promise<void> {
    const existing = this.store.salaryPayments.get(payment.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'SalaryPayment');
    }
    this.store.salaryPayments.set(payment.id, structuredClone(payment));
  }

  async deleteSalaryPayment(_ctx: OrgContext, paymentId: string): Promise<void> {
    this.store.salaryPayments.delete(paymentId);
  }

  async deleteSalaryPaymentsForEntry(_ctx: OrgContext, payrollEntryId: string): Promise<void> {
    for (const [id, p] of this.store.salaryPayments.entries()) {
      if (p.payrollEntryId === payrollEntryId) {
        this.store.salaryPayments.delete(id);
      }
    }
  }

  async deleteSalaryPaymentsForRun(_ctx: OrgContext, payrollRunId: string): Promise<void> {
    for (const [id, p] of this.store.salaryPayments.entries()) {
      if (p.payrollRunId === payrollRunId) {
        this.store.salaryPayments.delete(id);
      }
    }
  }

  async listAdvances(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<EmployeeAdvance>> {
    const filtered = Array.from(this.store.employeeAdvances.values())
      .filter((a) => (filter.employeeId ? a.employeeId === filter.employeeId : true))
      .sort(
        (a, b) =>
          b.advanceDate.localeCompare(a.advanceDate) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((a) => structuredClone(a)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findAdvanceById(
    _ctx: OrgContext,
    advanceId: string,
    _tx?: TransactionScope,
  ): Promise<EmployeeAdvance | null> {
    const found = this.store.employeeAdvances.get(advanceId);
    return found ? structuredClone(found) : null;
  }

  async listAdvancesByIds(
    _ctx: OrgContext,
    advanceIds: readonly string[],
    _tx?: TransactionScope,
  ): Promise<readonly EmployeeAdvance[]> {
    if (advanceIds.length === 0) return [];
    const idSet = new Set(advanceIds);
    return Array.from(this.store.employeeAdvances.values())
      .filter((a) => idSet.has(a.id))
      .map((a) => structuredClone(a));
  }

  async saveAdvance(
    _ctx: OrgContext,
    advance: EmployeeAdvance,
    expectedVersion?: number,
  ): Promise<void> {
    const existing = this.store.employeeAdvances.get(advance.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'EmployeeAdvance');
    }
    this.store.employeeAdvances.set(advance.id, structuredClone(advance));
  }

  async deleteAdvance(_ctx: OrgContext, advanceId: string): Promise<void> {
    this.store.employeeAdvances.delete(advanceId);
  }

  async listAdvanceRepayments(_ctx: OrgContext, advanceId: string): Promise<readonly AdvanceRepayment[]> {
    return Array.from(this.store.advanceRepayments.values())
      .filter((r) => r.advanceId === advanceId)
      .sort((a, b) => b.repaidAt.getTime() - a.repaidAt.getTime())
      .map((r) => structuredClone(r));
  }

  async listAdvanceRepaymentsForEntry(
    _ctx: OrgContext,
    payrollEntryId: string,
  ): Promise<readonly AdvanceRepayment[]> {
    return Array.from(this.store.advanceRepayments.values())
      .filter((r) => r.payrollEntryId === payrollEntryId)
      .map((r) => structuredClone(r));
  }

  async listAdvanceRepaymentsForEntries(
    _ctx: OrgContext,
    payrollEntryIds: readonly string[],
    _tx?: TransactionScope,
  ): Promise<readonly AdvanceRepayment[]> {
    if (payrollEntryIds.length === 0) return [];
    const entrySet = new Set(payrollEntryIds);
    return Array.from(this.store.advanceRepayments.values())
      .filter((r) => Boolean(r.payrollEntryId && entrySet.has(r.payrollEntryId)))
      .map((r) => structuredClone(r));
  }

  async appendAdvanceRepayment(_ctx: OrgContext, repayment: AdvanceRepayment): Promise<void> {
    this.store.advanceRepayments.set(repayment.id, structuredClone(repayment));
  }

  async deleteAdvanceRepaymentsForEntries(
    _ctx: OrgContext,
    payrollEntryIds: readonly string[],
  ): Promise<void> {
    if (payrollEntryIds.length === 0) return;
    const entrySet = new Set(payrollEntryIds);
    for (const [id, rep] of this.store.advanceRepayments.entries()) {
      if (rep.payrollEntryId && entrySet.has(rep.payrollEntryId)) {
        this.store.advanceRepayments.delete(id);
      }
    }
  }
}
