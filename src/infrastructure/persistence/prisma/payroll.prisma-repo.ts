import type {
  AdvanceRepayment as PrismaAdvanceRepayment,
  EmployeeAdvance as PrismaEmployeeAdvance,
  PayrollEntry as PrismaPayrollEntry,
  PayrollEntryLineItem as PrismaPayrollEntryLineItem,
  PayrollPolicy as PrismaPayrollPolicy,
  PayrollRun as PrismaPayrollRun,
  Payslip as PrismaPayslip,
  Prisma,
  SalaryComponent as PrismaSalaryComponent,
  SalaryPayment as PrismaSalaryPayment,
  SalaryStructureTemplate as PrismaSalaryStructureTemplate,
  SalaryStructureTemplateItem as PrismaSalaryStructureTemplateItem,
} from '@prisma/client';
import { AppError, type LocalDateString, type OrgContext } from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type TransactionScope,
} from '@shared/persistence';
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
} from '@modules/payroll/domain/payroll';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import {
  fetchPaginatedRows,
  fromUtcDate,
  halfDaysToDecimalString,
  mapPrismaConflictError,
  minorToDecimalString,
  toJsonSafe,
  toNullableJsonSafe,
  toUtcDate,
} from './prisma-helpers';
import type { PrismaUnitOfWork } from './prisma-unit-of-work';

function mapPolicy(row: PrismaPayrollPolicy): PayrollPolicy {
  return {
    id: row.id,
    name: row.name,
    payCycleAnchorDay: row.payCycleAnchorDay,
    paydayOffsetDays: row.paydayOffsetDays,
    prorationBasis: row.prorationBasis,
    roundingMode: row.roundingMode,
    countHolidaysAsPayable: row.countHolidaysAsPayable,
    countPaidLeaveAsPayable: row.countPaidLeaveAsPayable,
    countWeeklyOffsAsPayable: row.countWeeklyOffsAsPayable,
    autoDeductApprovedAdvances: row.autoDeductApprovedAdvances,
    statutoryConfigJson: (row.statutoryConfigJson as Record<string, unknown>) ?? {},
    isDefault: row.isDefault,
    isActive: row.isActive,
    effectiveFrom: fromUtcDate(row.effectiveFrom),
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapComponent(row: PrismaSalaryComponent): SalaryComponent {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category,
    calcType: row.calcType,
    defaultBasisPoints: row.defaultBasisPoints,
    isProrated: row.isProrated,
    isTaxable: row.isTaxable,
    displayOrder: row.displayOrder,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapTemplate(
  row: PrismaSalaryStructureTemplate & { items: PrismaSalaryStructureTemplateItem[] },
): SalaryStructureTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isActive: row.isActive,
    items: row.items.map((item) => ({
      id: item.id,
      templateId: item.templateId,
      componentId: item.componentId,
      calcTypeOverride: item.calcTypeOverride,
      amountMinor: item.amountMinor,
      basisPoints: item.basisPoints,
      sortOrder: item.sortOrder,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRun(row: PrismaPayrollRun): PayrollRun {
  return {
    id: row.id,
    policyId: row.policyId,
    year: row.year,
    month: row.month,
    periodStart: fromUtcDate(row.periodStart),
    periodEnd: fromUtcDate(row.periodEnd),
    currency: row.currency,
    status: row.status,
    employeeCount: row.employeeCount,
    totalGrossMinor: row.totalGrossMinor,
    totalDeductionsMinor: row.totalDeductionsMinor,
    totalNetMinor: row.totalNetMinor,
    finalizedAt: row.finalizedAt,
    finalizedByUserId: row.finalizedByUserId,
    paidAt: row.paidAt,
    voidReason: row.voidReason,
    version: row.version,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEntry(
  row: PrismaPayrollEntry & { lineItems: PrismaPayrollEntryLineItem[] },
): PayrollEntry {
  return {
    id: row.id,
    payrollRunId: row.payrollRunId,
    employeeId: row.employeeId,
    salaryPackageId: row.salaryPackageId,
    monthlySalaryMinor: row.monthlySalaryMinor,
    dailySalaryMinor: row.dailySalaryMinor,
    periodDaysHalf: row.periodDaysHalf,
    presentDays: row.presentDays,
    halfDays: row.halfDays,
    absentDays: row.absentDays,
    paidLeaveDaysHalf: row.paidLeaveDaysHalf,
    unpaidLeaveDaysHalf: row.unpaidLeaveDaysHalf,
    holidayDays: row.holidayDays,
    payableDaysHalf: row.payableDaysHalf,
    lopDaysHalf: row.lopDaysHalf,
    attendanceSalaryMinor: row.attendanceSalaryMinor,
    bonusMinor: row.bonusMinor,
    grossEarningsMinor: row.grossEarningsMinor,
    totalDeductionsMinor: row.totalDeductionsMinor,
    employerContribMinor: row.employerContribMinor,
    advanceDeductedMinor: row.advanceDeductedMinor,
    otherDeductionsMinor: row.otherDeductionsMinor,
    netPayMinor: row.netPayMinor,
    warningsJson: Array.isArray(row.warningsJson) ? (row.warningsJson as string[]) : null,
    status: row.status,
    finalizedAt: row.finalizedAt,
    finalizedByUserId: row.finalizedByUserId,
    lineItems: row.lineItems.map((item) => ({
      id: item.id,
      payrollEntryId: item.payrollEntryId,
      componentId: item.componentId,
      code: item.code,
      name: item.name,
      category: item.category,
      amountMinor: item.amountMinor,
      isAdjustment: item.isAdjustment,
      notes: item.notes,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapPayslip(row: PrismaPayslip): Payslip {
  return {
    id: row.id,
    payrollRunId: row.payrollRunId,
    payrollEntryId: row.payrollEntryId,
    employeeId: row.employeeId,
    year: row.year,
    month: row.month,
    payslipNumber: row.payslipNumber,
    currency: row.currency,
    grossEarningsMinor: row.grossEarningsMinor,
    totalDeductionsMinor: row.totalDeductionsMinor,
    netPayMinor: row.netPayMinor,
    snapshotJson: (row.snapshotJson as Record<string, unknown>) ?? {},
    issuedAt: row.issuedAt,
  };
}

function mapSalaryPayment(row: PrismaSalaryPayment): SalaryPayment {
  return {
    id: row.id,
    payrollRunId: row.payrollRunId,
    payrollEntryId: row.payrollEntryId,
    employeeId: row.employeeId,
    currency: row.currency,
    amountMinor: row.amountMinor,
    paymentDate: fromUtcDate(row.paymentDate),
    paymentMethod: row.paymentMethod,
    allocationMode: row.allocationMode,
    paymentBatchId: row.paymentBatchId,
    status: row.status,
    referenceNumber: row.referenceNumber,
    remarks: row.remarks,
    idempotencyKey: row.idempotencyKey,
    paidAt: row.paidAt,
    failureReason: row.failureReason,
    processedByUserId: row.processedByUserId,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAdvance(row: PrismaEmployeeAdvance): EmployeeAdvance {
  return {
    id: row.id,
    employeeId: row.employeeId,
    currency: row.currency,
    principalAmountMinor: row.principalAmountMinor,
    remainingBalanceMinor: row.remainingBalanceMinor,
    advanceDate: fromUtcDate(row.advanceDate),
    applicableYear: row.applicableYear,
    applicableMonth: row.applicableMonth,
    paymentMethod: row.paymentMethod,
    referenceNumber: row.referenceNumber,
    remarks: row.remarks,
    status: row.status,
    issuedByUserId: row.issuedByUserId,
    deductedAt: row.deductedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAdvanceRepayment(row: PrismaAdvanceRepayment): AdvanceRepayment {
  return {
    id: row.id,
    advanceId: row.advanceId,
    employeeId: row.employeeId,
    payrollEntryId: row.payrollEntryId,
    currency: row.currency,
    amountMinor: row.amountMinor,
    repaidAt: row.repaidAt,
    notes: row.notes,
  };
}

export class PrismaPayrollRepository implements PayrollRepository {
  private policiesCache: {
    readonly value: readonly PayrollPolicy[];
    readonly expiresAtMs: number;
  } | null = null;
  private componentsCache: {
    readonly value: readonly SalaryComponent[];
    readonly expiresAtMs: number;
  } | null = null;
  private static readonly PAYROLL_META_CACHE_TTL_MS = 30_000;

  constructor(private readonly uow: PrismaUnitOfWork) {}

  async listPolicies(_ctx: OrgContext): Promise<readonly PayrollPolicy[]> {
    const nowMs = Date.now();
    if (this.policiesCache && nowMs < this.policiesCache.expiresAtMs) {
      return this.policiesCache.value.map((p) => structuredClone(p));
    }
    const db = this.uow.resolveExecutor();
    const rows = await db.payrollPolicy.findMany({ orderBy: { createdAt: 'asc' } });
    const mapped = rows.map(mapPolicy);
    this.policiesCache = {
      value: mapped.map((p) => structuredClone(p)),
      expiresAtMs: nowMs + PrismaPayrollRepository.PAYROLL_META_CACHE_TTL_MS,
    };
    return mapped;
  }

  async findPolicyById(_ctx: OrgContext, policyId: string): Promise<PayrollPolicy | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.payrollPolicy.findUnique({ where: { id: policyId } });
    return row ? mapPolicy(row) : null;
  }

  async findDefaultPolicy(ctx: OrgContext): Promise<PayrollPolicy | null> {
    const policies = await this.listPolicies(ctx);
    return policies.find((p) => p.isDefault && p.isActive) ?? null;
  }

  async savePolicy(
    _ctx: OrgContext,
    policy: PayrollPolicy,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    this.policiesCache = null;
    const data = {
      name: policy.name,
      payCycleAnchorDay: policy.payCycleAnchorDay,
      paydayOffsetDays: policy.paydayOffsetDays,
      prorationBasis: policy.prorationBasis,
      roundingMode: policy.roundingMode,
      countHolidaysAsPayable: policy.countHolidaysAsPayable,
      countPaidLeaveAsPayable: policy.countPaidLeaveAsPayable,
      countWeeklyOffsAsPayable: policy.countWeeklyOffsAsPayable,
      autoDeductApprovedAdvances: policy.autoDeductApprovedAdvances,
      statutoryConfigJson: toJsonSafe(policy.statutoryConfigJson),
      isDefault: policy.isDefault,
      isActive: policy.isActive,
      effectiveFrom: toUtcDate(policy.effectiveFrom),
      version: policy.version,
      updatedAt: policy.updatedAt,
    };

    const existing = await db.payrollPolicy.findUnique({
      where: { id: policy.id },
      select: { id: true, version: true },
    });

    if (!existing) {
      await db.payrollPolicy.create({ data: { id: policy.id, createdAt: policy.createdAt, ...data } });
      return;
    }

    if (expectedVersion !== undefined) {
      if (existing.version !== expectedVersion) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `PayrollPolicy was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
        );
      }
      const updated = await db.payrollPolicy.updateMany({
        where: { id: policy.id, version: expectedVersion },
        data,
      });
      if (updated.count === 0) {
        throw new AppError('CONCURRENT_MODIFICATION', `PayrollPolicy was modified concurrently.`);
      }
      return;
    }

    await db.payrollPolicy.update({ where: { id: policy.id }, data });
  }

  async listSalaryComponents(_ctx: OrgContext): Promise<readonly SalaryComponent[]> {
    const nowMs = Date.now();
    if (this.componentsCache && nowMs < this.componentsCache.expiresAtMs) {
      return this.componentsCache.value.map((c) => structuredClone(c));
    }
    const db = this.uow.resolveExecutor();
    const rows = await db.salaryComponent.findMany({ orderBy: { displayOrder: 'asc' } });
    const mapped = rows.map(mapComponent);
    this.componentsCache = {
      value: mapped.map((c) => structuredClone(c)),
      expiresAtMs: nowMs + PrismaPayrollRepository.PAYROLL_META_CACHE_TTL_MS,
    };
    return mapped;
  }

  async saveSalaryComponent(
    _ctx: OrgContext,
    component: SalaryComponent,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    this.componentsCache = null;
    const data = {
      code: component.code,
      name: component.name,
      category: component.category,
      calcType: component.calcType,
      defaultBasisPoints: component.defaultBasisPoints,
      isProrated: component.isProrated,
      isTaxable: component.isTaxable,
      displayOrder: component.displayOrder,
      isActive: component.isActive,
      updatedAt: component.updatedAt,
    };
    try {
      await db.salaryComponent.upsert({
        where: { id: component.id },
        create: { id: component.id, createdAt: component.createdAt, ...data },
        update: data,
      });
    } catch (error) {
      mapPrismaConflictError(error, `Salary component code "${component.code}" already exists.`);
    }
  }

  async listSalaryTemplates(_ctx: OrgContext): Promise<readonly SalaryStructureTemplate[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.salaryStructureTemplate.findMany({
      include: { items: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(mapTemplate);
  }

  async saveSalaryTemplate(
    ctx: OrgContext,
    template: SalaryStructureTemplate,
    tx?: TransactionScope,
  ): Promise<void> {
    const execute = async (scope: TransactionScope) => {
      const db = this.uow.resolveExecutor(scope);
      await db.salaryStructureTemplate.upsert({
        where: { id: template.id },
        create: {
          id: template.id,
          name: template.name,
          description: template.description,
          isActive: template.isActive,
          createdAt: template.createdAt,
          updatedAt: template.updatedAt,
        },
        update: {
          name: template.name,
          description: template.description,
          isActive: template.isActive,
          updatedAt: template.updatedAt,
        },
      });
      await db.salaryStructureTemplateItem.deleteMany({ where: { templateId: template.id } });
      if (template.items.length > 0) {
        await db.salaryStructureTemplateItem.createMany({
          data: template.items.map((item) => ({
            id: item.id,
            templateId: template.id,
            componentId: item.componentId,
            calcTypeOverride: item.calcTypeOverride,
            amountMinor: item.amountMinor,
            basisPoints: item.basisPoints,
            sortOrder: item.sortOrder,
          })),
        });
      }
    };

    if (tx) {
      await execute(tx);
    } else {
      await this.uow.runInOrgTransaction(ctx, execute);
    }
  }

  async listRuns(
    _ctx: OrgContext,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<PayrollRun>> {
    const db = this.uow.resolveExecutor();
    const { rows, total } = await fetchPaginatedRows(
      pagination,
      (skip, take) =>
        db.payrollRun.findMany({
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
          skip,
          take,
        }),
      () => db.payrollRun.count(),
    );
    return buildPaginatedResult(rows.map(mapRun), total, pagination.page, pagination.pageSize);
  }

  async findRunById(
    _ctx: OrgContext,
    runId: string,
    tx?: TransactionScope,
  ): Promise<PayrollRun | null> {
    const db = this.uow.resolveExecutor(tx);
    const row = await db.payrollRun.findUnique({ where: { id: runId } });
    return row ? mapRun(row) : null;
  }

  async findActiveRunByPeriod(
    _ctx: OrgContext,
    year: number,
    month: number,
  ): Promise<PayrollRun | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.payrollRun.findFirst({
      where: { year, month, status: { not: 'VOIDED' } },
    });
    return row ? mapRun(row) : null;
  }

  async isDateLockedByFinalizedPayroll(
    _ctx: OrgContext,
    date: LocalDateString,
    employeeId?: string,
  ): Promise<boolean> {
    const db = this.uow.resolveExecutor();
    const target = toUtcDate(date);
    if (!employeeId) {
      const count = await db.payrollRun.count({
        where: {
          status: { in: ['FINALIZED', 'PAID'] },
          periodStart: { lte: target },
          periodEnd: { gte: target },
        },
      });
      return count > 0;
    }

    const finalizedEntryCount = await db.payrollEntry.count({
      where: {
        employeeId,
        payrollRun: {
          status: { not: 'VOIDED' },
          periodStart: { lte: target },
          periodEnd: { gte: target },
        },
        OR: [
          { status: { in: ['FINALIZED', 'PAID'] } },
          { finalizedAt: { not: null } },
          { payrollRun: { status: { in: ['FINALIZED', 'PAID'] } } },
        ],
      },
    });
    return finalizedEntryCount > 0;
  }

  async saveRun(
    _ctx: OrgContext,
    run: PayrollRun,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      policyId: run.policyId,
      year: run.year,
      month: run.month,
      periodStart: toUtcDate(run.periodStart),
      periodEnd: toUtcDate(run.periodEnd),
      currency: run.currency,
      status: run.status,
      employeeCount: run.employeeCount,
      totalGrossMinor: run.totalGrossMinor,
      totalGrossDecimal: minorToDecimalString(run.totalGrossMinor),
      totalDeductionsMinor: run.totalDeductionsMinor,
      totalDeductionsDecimal: minorToDecimalString(run.totalDeductionsMinor),
      totalNetMinor: run.totalNetMinor,
      totalNetDecimal: minorToDecimalString(run.totalNetMinor),
      finalizedAt: run.finalizedAt,
      finalizedByUserId: run.finalizedByUserId,
      paidAt: run.paidAt,
      voidReason: run.voidReason,
      version: run.version,
      createdByUserId: run.createdByUserId,
      updatedAt: run.updatedAt,
    };

    try {
      const existing = await db.payrollRun.findUnique({
        where: { id: run.id },
        select: { id: true, version: true },
      });

      if (!existing) {
        await db.payrollRun.create({ data: { id: run.id, createdAt: run.createdAt, ...data } });
        return;
      }

      if (expectedVersion !== undefined) {
        if (existing.version !== expectedVersion) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            `PayrollRun was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
          );
        }
        const updated = await db.payrollRun.updateMany({
          where: { id: run.id, version: expectedVersion },
          data,
        });
        if (updated.count === 0) {
          throw new AppError('CONCURRENT_MODIFICATION', `PayrollRun was modified concurrently.`);
        }
        return;
      }

      await db.payrollRun.update({ where: { id: run.id }, data });
    } catch (error) {
      mapPrismaConflictError(
        error,
        `An active payroll run already exists for ${run.year}-${String(run.month).padStart(2, '0')}.`,
      );
    }
  }

  async deleteRun(
    _ctx: OrgContext,
    payrollRunId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.payrollRun.deleteMany({ where: { id: payrollRunId } });
  }

  async listEntriesForRun(
    _ctx: OrgContext,
    payrollRunId: string,
    tx?: TransactionScope,
  ): Promise<readonly PayrollEntry[]> {
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.payrollEntry.findMany({
      where: { payrollRunId },
      include: { lineItems: true },
    });
    return rows.map(mapEntry);
  }

  async listEntriesForRuns(
    _ctx: OrgContext,
    payrollRunIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<readonly PayrollEntry[]> {
    if (payrollRunIds.length === 0) return [];
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.payrollEntry.findMany({
      where: { payrollRunId: { in: [...payrollRunIds] } },
      include: { lineItems: true },
    });
    return rows.map(mapEntry);
  }

  async listEntriesForEmployee(
    _ctx: OrgContext,
    employeeId: string,
    tx?: TransactionScope,
  ): Promise<readonly PayrollEntry[]> {
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.payrollEntry.findMany({
      where: { employeeId },
      include: { lineItems: true },
    });
    return rows.map(mapEntry);
  }

  async findEntryById(
    _ctx: OrgContext,
    entryId: string,
    tx?: TransactionScope,
  ): Promise<PayrollEntry | null> {
    const db = this.uow.resolveExecutor(tx);
    const row = await db.payrollEntry.findUnique({
      where: { id: entryId },
      include: { lineItems: true },
    });
    return row ? mapEntry(row) : null;
  }

  async findEntryByRunAndEmployee(
    _ctx: OrgContext,
    payrollRunId: string,
    employeeId: string,
    tx?: TransactionScope,
  ): Promise<PayrollEntry | null> {
    const db = this.uow.resolveExecutor(tx);
    const row = await db.payrollEntry.findUnique({
      where: {
        payrollRunId_employeeId: {
          payrollRunId,
          employeeId,
        },
      },
      include: { lineItems: true },
    });
    return row ? mapEntry(row) : null;
  }

  async lockEntryForPayment(
    _ctx: OrgContext,
    entryId: string,
    tx: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.$executeRaw`SELECT id FROM "payroll_entries" WHERE id = ${entryId}::uuid FOR UPDATE`;
  }

  async saveEntry(ctx: OrgContext, entry: PayrollEntry, tx?: TransactionScope): Promise<void> {
    const execute = async (scope: TransactionScope) => {
      const db = this.uow.resolveExecutor(scope);
      await db.payrollEntry.upsert({
        where: { id: entry.id },
        create: {
          id: entry.id,
          payrollRunId: entry.payrollRunId,
          employeeId: entry.employeeId,
          salaryPackageId: entry.salaryPackageId,
          monthlySalaryMinor: entry.monthlySalaryMinor,
          monthlySalaryDecimal: minorToDecimalString(entry.monthlySalaryMinor),
          dailySalaryMinor: entry.dailySalaryMinor,
          dailySalaryDecimal: minorToDecimalString(entry.dailySalaryMinor),
          periodDaysHalf: entry.periodDaysHalf,
          presentDays: entry.presentDays,
          halfDays: entry.halfDays,
          absentDays: entry.absentDays,
          paidLeaveDaysHalf: entry.paidLeaveDaysHalf,
          unpaidLeaveDaysHalf: entry.unpaidLeaveDaysHalf,
          holidayDays: entry.holidayDays,
          payableDaysHalf: entry.payableDaysHalf,
          payableDays: halfDaysToDecimalString(entry.payableDaysHalf),
          lopDaysHalf: entry.lopDaysHalf,
          attendanceSalaryMinor: entry.attendanceSalaryMinor,
          attendanceSalaryDecimal: minorToDecimalString(entry.attendanceSalaryMinor),
          bonusMinor: entry.bonusMinor,
          bonusDecimal: minorToDecimalString(entry.bonusMinor),
          grossEarningsMinor: entry.grossEarningsMinor,
          grossEarningsDecimal: minorToDecimalString(entry.grossEarningsMinor),
          totalDeductionsMinor: entry.totalDeductionsMinor,
          totalDeductionsDecimal: minorToDecimalString(entry.totalDeductionsMinor),
          employerContribMinor: entry.employerContribMinor,
          advanceDeductedMinor: entry.advanceDeductedMinor,
          advanceDeductedDecimal: minorToDecimalString(entry.advanceDeductedMinor),
          otherDeductionsMinor: entry.otherDeductionsMinor,
          otherDeductionsDecimal: minorToDecimalString(entry.otherDeductionsMinor),
          netPayMinor: entry.netPayMinor,
          netPayDecimal: minorToDecimalString(entry.netPayMinor),
          warningsJson: toNullableJsonSafe(entry.warningsJson),
          status: entry.status ?? 'CALCULATED',
          finalizedAt: entry.finalizedAt ?? null,
          finalizedByUserId: entry.finalizedByUserId ?? null,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
        },
        update: {
          salaryPackageId: entry.salaryPackageId,
          monthlySalaryMinor: entry.monthlySalaryMinor,
          monthlySalaryDecimal: minorToDecimalString(entry.monthlySalaryMinor),
          dailySalaryMinor: entry.dailySalaryMinor,
          dailySalaryDecimal: minorToDecimalString(entry.dailySalaryMinor),
          periodDaysHalf: entry.periodDaysHalf,
          presentDays: entry.presentDays,
          halfDays: entry.halfDays,
          absentDays: entry.absentDays,
          paidLeaveDaysHalf: entry.paidLeaveDaysHalf,
          unpaidLeaveDaysHalf: entry.unpaidLeaveDaysHalf,
          holidayDays: entry.holidayDays,
          payableDaysHalf: entry.payableDaysHalf,
          payableDays: halfDaysToDecimalString(entry.payableDaysHalf),
          lopDaysHalf: entry.lopDaysHalf,
          attendanceSalaryMinor: entry.attendanceSalaryMinor,
          attendanceSalaryDecimal: minorToDecimalString(entry.attendanceSalaryMinor),
          bonusMinor: entry.bonusMinor,
          bonusDecimal: minorToDecimalString(entry.bonusMinor),
          grossEarningsMinor: entry.grossEarningsMinor,
          grossEarningsDecimal: minorToDecimalString(entry.grossEarningsMinor),
          totalDeductionsMinor: entry.totalDeductionsMinor,
          totalDeductionsDecimal: minorToDecimalString(entry.totalDeductionsMinor),
          employerContribMinor: entry.employerContribMinor,
          advanceDeductedMinor: entry.advanceDeductedMinor,
          advanceDeductedDecimal: minorToDecimalString(entry.advanceDeductedMinor),
          otherDeductionsMinor: entry.otherDeductionsMinor,
          otherDeductionsDecimal: minorToDecimalString(entry.otherDeductionsMinor),
          netPayMinor: entry.netPayMinor,
          netPayDecimal: minorToDecimalString(entry.netPayMinor),
          warningsJson: toNullableJsonSafe(entry.warningsJson),
          status: entry.status ?? 'CALCULATED',
          finalizedAt: entry.finalizedAt ?? null,
          finalizedByUserId: entry.finalizedByUserId ?? null,
          updatedAt: entry.updatedAt,
        },
      });
      await db.payrollEntryLineItem.deleteMany({ where: { payrollEntryId: entry.id } });
      if (entry.lineItems.length > 0) {
        await db.payrollEntryLineItem.createMany({
          data: entry.lineItems.map((item) => ({
            id: item.id,
            payrollEntryId: entry.id,
            componentId: item.componentId,
            code: item.code,
            name: item.name,
            category: item.category,
            amountMinor: item.amountMinor,
            amountDecimal: minorToDecimalString(item.amountMinor),
            isAdjustment: item.isAdjustment,
            notes: item.notes,
          })),
        });
      }
    };

    if (tx) {
      await execute(tx);
    } else {
      await this.uow.runInOrgTransaction(ctx, execute);
    }
  }

  async deleteEntry(
    _ctx: OrgContext,
    payrollEntryId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.payrollEntryLineItem.deleteMany({ where: { payrollEntryId } });
    await db.payrollEntry.deleteMany({ where: { id: payrollEntryId } });
  }

  async saveEntriesForRun(
    ctx: OrgContext,
    payrollRunId: string,
    entries: readonly PayrollEntry[],
    tx?: TransactionScope,
  ): Promise<void> {
    const execute = async (scope: TransactionScope) => {
      const db = this.uow.resolveExecutor(scope);
      await db.payrollEntryLineItem.deleteMany({
        where: { payrollEntry: { payrollRunId } },
      });
      await db.payrollEntry.deleteMany({ where: { payrollRunId } });

      if (entries.length > 0) {
        await db.payrollEntry.createMany({
          data: entries.map((entry) => ({
            id: entry.id,
            payrollRunId: entry.payrollRunId,
            employeeId: entry.employeeId,
            salaryPackageId: entry.salaryPackageId,
            monthlySalaryMinor: entry.monthlySalaryMinor,
            monthlySalaryDecimal: minorToDecimalString(entry.monthlySalaryMinor),
            dailySalaryMinor: entry.dailySalaryMinor,
            dailySalaryDecimal: minorToDecimalString(entry.dailySalaryMinor),
            periodDaysHalf: entry.periodDaysHalf,
            presentDays: entry.presentDays,
            halfDays: entry.halfDays,
            absentDays: entry.absentDays,
            paidLeaveDaysHalf: entry.paidLeaveDaysHalf,
            unpaidLeaveDaysHalf: entry.unpaidLeaveDaysHalf,
            holidayDays: entry.holidayDays,
            payableDaysHalf: entry.payableDaysHalf,
            payableDays: halfDaysToDecimalString(entry.payableDaysHalf),
            lopDaysHalf: entry.lopDaysHalf,
            attendanceSalaryMinor: entry.attendanceSalaryMinor,
            attendanceSalaryDecimal: minorToDecimalString(entry.attendanceSalaryMinor),
            bonusMinor: entry.bonusMinor,
            bonusDecimal: minorToDecimalString(entry.bonusMinor),
            grossEarningsMinor: entry.grossEarningsMinor,
            grossEarningsDecimal: minorToDecimalString(entry.grossEarningsMinor),
            totalDeductionsMinor: entry.totalDeductionsMinor,
            totalDeductionsDecimal: minorToDecimalString(entry.totalDeductionsMinor),
            employerContribMinor: entry.employerContribMinor,
            advanceDeductedMinor: entry.advanceDeductedMinor,
            advanceDeductedDecimal: minorToDecimalString(entry.advanceDeductedMinor),
            otherDeductionsMinor: entry.otherDeductionsMinor,
            otherDeductionsDecimal: minorToDecimalString(entry.otherDeductionsMinor),
            netPayMinor: entry.netPayMinor,
            netPayDecimal: minorToDecimalString(entry.netPayMinor),
            warningsJson: toNullableJsonSafe(entry.warningsJson),
            status: entry.status ?? 'CALCULATED',
            finalizedAt: entry.finalizedAt ?? null,
            finalizedByUserId: entry.finalizedByUserId ?? null,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          })),
        });
        const allLineItems = entries.flatMap((entry) =>
          entry.lineItems.map((item) => ({
            id: item.id,
            payrollEntryId: entry.id,
            componentId: item.componentId,
            code: item.code,
            name: item.name,
            category: item.category,
            amountMinor: item.amountMinor,
            amountDecimal: minorToDecimalString(item.amountMinor),
            isAdjustment: item.isAdjustment,
            notes: item.notes,
          })),
        );
        if (allLineItems.length > 0) {
          await db.payrollEntryLineItem.createMany({ data: allLineItems });
        }
      }
    };

    if (tx) {
      await execute(tx);
    } else {
      await this.uow.runInOrgTransaction(ctx, execute);
    }
  }

  async listPayslips(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly year?: number; readonly month?: number },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<Payslip>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.PayslipWhereInput = {};
    if (filter.employeeId) where.employeeId = filter.employeeId;
    if (filter.year) where.year = filter.year;
    if (filter.month) where.month = filter.month;

    const { rows, total } = await fetchPaginatedRows(
      pagination,
      (skip, take) =>
        db.payslip.findMany({
          where,
          orderBy: { issuedAt: 'desc' },
          skip,
          take,
        }),
      () => db.payslip.count({ where }),
    );

    return buildPaginatedResult(rows.map(mapPayslip), total, pagination.page, pagination.pageSize);
  }

  async findPayslipById(_ctx: OrgContext, payslipId: string): Promise<Payslip | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.payslip.findUnique({ where: { id: payslipId } });
    return row ? mapPayslip(row) : null;
  }

  async savePayslips(
    ctx: OrgContext,
    payslips: readonly Payslip[],
    tx?: TransactionScope,
  ): Promise<void> {
    const execute = async (scope: TransactionScope) => {
      const db = this.uow.resolveExecutor(scope);
      try {
        for (const slip of payslips) {
          await db.payslip.upsert({
            where: { id: slip.id },
            create: {
              id: slip.id,
              payrollRunId: slip.payrollRunId,
              payrollEntryId: slip.payrollEntryId,
              employeeId: slip.employeeId,
              year: slip.year,
              month: slip.month,
              payslipNumber: slip.payslipNumber,
              currency: slip.currency,
              grossEarningsMinor: slip.grossEarningsMinor,
              grossEarningsDecimal: minorToDecimalString(slip.grossEarningsMinor),
              totalDeductionsMinor: slip.totalDeductionsMinor,
              totalDeductionsDecimal: minorToDecimalString(slip.totalDeductionsMinor),
              netPayMinor: slip.netPayMinor,
              netPayDecimal: minorToDecimalString(slip.netPayMinor),
              snapshotJson: toJsonSafe(slip.snapshotJson),
              issuedAt: slip.issuedAt,
            },
            update: {
              grossEarningsMinor: slip.grossEarningsMinor,
              grossEarningsDecimal: minorToDecimalString(slip.grossEarningsMinor),
              totalDeductionsMinor: slip.totalDeductionsMinor,
              totalDeductionsDecimal: minorToDecimalString(slip.totalDeductionsMinor),
              netPayMinor: slip.netPayMinor,
              netPayDecimal: minorToDecimalString(slip.netPayMinor),
              snapshotJson: toJsonSafe(slip.snapshotJson),
            },
          });
        }
      } catch (error) {
        mapPrismaConflictError(error, 'Payslip already issued for this payroll entry or number.');
      }
    };

    if (tx) {
      await execute(tx);
    } else {
      await this.uow.runInOrgTransaction(ctx, execute);
    }
  }

  async deletePayslipForEntry(
    _ctx: OrgContext,
    payrollEntryId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.payslip.deleteMany({ where: { payrollEntryId } });
  }

  async deletePayslipsForRun(
    _ctx: OrgContext,
    payrollRunId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.payslip.deleteMany({ where: { payrollRunId } });
  }

  async listSalaryPaymentsForRun(
    _ctx: OrgContext,
    payrollRunId: string,
    tx?: TransactionScope,
  ): Promise<readonly SalaryPayment[]> {
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.salaryPayment.findMany({
      where: { payrollRunId },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(mapSalaryPayment);
  }

  async listSalaryPayments(
    _ctx: OrgContext,
    filter: { readonly payrollRunId?: string; readonly employeeId?: string },
    tx?: TransactionScope,
  ): Promise<readonly SalaryPayment[]> {
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.salaryPayment.findMany({
      where: {
        ...(filter.payrollRunId ? { payrollRunId: filter.payrollRunId } : {}),
        ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
      },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(mapSalaryPayment);
  }

  async listSalaryPaymentsByBatchId(
    _ctx: OrgContext,
    paymentBatchId: string,
    tx?: TransactionScope,
  ): Promise<readonly SalaryPayment[]> {
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.salaryPayment.findMany({
      where: { paymentBatchId },
      orderBy: [{ createdAt: 'asc' }],
    });
    return rows.map(mapSalaryPayment);
  }

  async findSalaryPaymentById(
    _ctx: OrgContext,
    paymentId: string,
    tx?: TransactionScope,
  ): Promise<SalaryPayment | null> {
    const db = this.uow.resolveExecutor(tx);
    const row = await db.salaryPayment.findUnique({ where: { id: paymentId } });
    return row ? mapSalaryPayment(row) : null;
  }

  async findSalaryPaymentByIdempotencyKey(
    _ctx: OrgContext,
    idempotencyKey: string,
    tx?: TransactionScope,
  ): Promise<SalaryPayment | null> {
    const db = this.uow.resolveExecutor(tx);
    const row = await db.salaryPayment.findUnique({ where: { idempotencyKey } });
    return row ? mapSalaryPayment(row) : null;
  }

  async saveSalaryPayment(
    _ctx: OrgContext,
    payment: SalaryPayment,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      payrollRunId: payment.payrollRunId,
      payrollEntryId: payment.payrollEntryId,
      employeeId: payment.employeeId,
      currency: payment.currency,
      amountMinor: payment.amountMinor,
      amountDecimal: minorToDecimalString(payment.amountMinor),
      paymentDate: toUtcDate(payment.paymentDate),
      paymentMethod: payment.paymentMethod,
      allocationMode: payment.allocationMode ?? 'SINGLE',
      paymentBatchId: payment.paymentBatchId ?? null,
      status: payment.status,
      referenceNumber: payment.referenceNumber,
      remarks: payment.remarks,
      idempotencyKey: payment.idempotencyKey ?? null,
      paidAt: payment.paidAt,
      failureReason: payment.failureReason,
      processedByUserId: payment.processedByUserId,
      version: payment.version,
      updatedAt: payment.updatedAt,
    };

    try {
      const existing = await db.salaryPayment.findUnique({
        where: { id: payment.id },
        select: { id: true, version: true },
      });

      if (!existing) {
        await db.salaryPayment.create({
          data: { id: payment.id, createdAt: payment.createdAt, ...data },
        });
        return;
      }

      if (expectedVersion !== undefined) {
        if (existing.version !== expectedVersion) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            `SalaryPayment was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
          );
        }
        const updated = await db.salaryPayment.updateMany({
          where: { id: payment.id, version: expectedVersion },
          data,
        });
        if (updated.count === 0) {
          throw new AppError('CONCURRENT_MODIFICATION', `SalaryPayment was modified concurrently.`);
        }
        return;
      }

      await db.salaryPayment.update({ where: { id: payment.id }, data });
    } catch (error) {
      mapPrismaConflictError(error, 'Salary payment conflict or duplicate idempotency key.');
    }
  }

  async deleteSalaryPayment(
    _ctx: OrgContext,
    paymentId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.salaryPayment.deleteMany({ where: { id: paymentId } });
  }

  async deleteSalaryPaymentsForEntry(
    _ctx: OrgContext,
    payrollEntryId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.salaryPayment.deleteMany({ where: { payrollEntryId } });
  }

  async deleteSalaryPaymentsForRun(
    _ctx: OrgContext,
    payrollRunId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.salaryPayment.deleteMany({ where: { payrollRunId } });
  }

  async listAdvances(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<EmployeeAdvance>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.EmployeeAdvanceWhereInput = {};
    if (filter.employeeId) where.employeeId = filter.employeeId;

    const { rows, total } = await fetchPaginatedRows(
      pagination,
      (skip, take) =>
        db.employeeAdvance.findMany({
          where,
          orderBy: [{ advanceDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take,
        }),
      () => db.employeeAdvance.count({ where }),
    );
    return buildPaginatedResult(rows.map(mapAdvance), total, pagination.page, pagination.pageSize);
  }

  async findAdvanceById(
    _ctx: OrgContext,
    advanceId: string,
    tx?: TransactionScope,
  ): Promise<EmployeeAdvance | null> {
    const db = this.uow.resolveExecutor(tx);
    const row = await db.employeeAdvance.findUnique({ where: { id: advanceId } });
    return row ? mapAdvance(row) : null;
  }

  async listAdvancesByIds(
    _ctx: OrgContext,
    advanceIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<readonly EmployeeAdvance[]> {
    if (advanceIds.length === 0) return [];
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.employeeAdvance.findMany({
      where: { id: { in: [...advanceIds] } },
    });
    return rows.map(mapAdvance);
  }

  async saveAdvance(
    _ctx: OrgContext,
    advance: EmployeeAdvance,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      employeeId: advance.employeeId,
      currency: advance.currency,
      principalAmountMinor: advance.principalAmountMinor,
      principalAmountDecimal: minorToDecimalString(advance.principalAmountMinor),
      remainingBalanceMinor: advance.remainingBalanceMinor,
      remainingBalanceDecimal: minorToDecimalString(advance.remainingBalanceMinor),
      advanceDate: toUtcDate(advance.advanceDate),
      applicableYear: advance.applicableYear,
      applicableMonth: advance.applicableMonth,
      paymentMethod: advance.paymentMethod,
      referenceNumber: advance.referenceNumber,
      remarks: advance.remarks,
      status: advance.status,
      issuedByUserId: advance.issuedByUserId,
      deductedAt: advance.deductedAt,
      version: advance.version,
      updatedAt: advance.updatedAt,
    };

    const existing = await db.employeeAdvance.findUnique({
      where: { id: advance.id },
      select: { id: true, version: true },
    });

    if (!existing) {
      await db.employeeAdvance.create({
        data: { id: advance.id, createdAt: advance.createdAt, ...data },
      });
      return;
    }

    if (expectedVersion !== undefined) {
      if (existing.version !== expectedVersion) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `EmployeeAdvance was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
        );
      }
      const updated = await db.employeeAdvance.updateMany({
        where: { id: advance.id, version: expectedVersion },
        data,
      });
      if (updated.count === 0) {
        throw new AppError('CONCURRENT_MODIFICATION', `EmployeeAdvance was modified concurrently.`);
      }
      return;
    }

    await db.employeeAdvance.update({ where: { id: advance.id }, data });
  }

  async deleteAdvance(
    _ctx: OrgContext,
    advanceId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.employeeAdvance.deleteMany({ where: { id: advanceId } });
  }

  async listAdvanceRepayments(
    _ctx: OrgContext,
    advanceId: string,
    tx?: TransactionScope,
  ): Promise<readonly AdvanceRepayment[]> {
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.advanceRepayment.findMany({
      where: { advanceId },
      orderBy: { repaidAt: 'desc' },
    });
    return rows.map(mapAdvanceRepayment);
  }

  async listAdvanceRepaymentsForEntry(
    _ctx: OrgContext,
    payrollEntryId: string,
  ): Promise<readonly AdvanceRepayment[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.advanceRepayment.findMany({
      where: { payrollEntryId },
    });
    return rows.map(mapAdvanceRepayment);
  }

  async listAdvanceRepaymentsForEntries(
    _ctx: OrgContext,
    payrollEntryIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<readonly AdvanceRepayment[]> {
    if (payrollEntryIds.length === 0) return [];
    const db = this.uow.resolveExecutor(tx);
    const rows = await db.advanceRepayment.findMany({
      where: { payrollEntryId: { in: [...payrollEntryIds] } },
    });
    return rows.map(mapAdvanceRepayment);
  }

  async appendAdvanceRepayment(
    _ctx: OrgContext,
    repayment: AdvanceRepayment,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.advanceRepayment.create({
      data: {
        id: repayment.id,
        advanceId: repayment.advanceId,
        employeeId: repayment.employeeId,
        payrollEntryId: repayment.payrollEntryId,
        currency: repayment.currency,
        amountMinor: repayment.amountMinor,
        amountDecimal: minorToDecimalString(repayment.amountMinor),
        repaidAt: repayment.repaidAt,
        notes: repayment.notes,
      },
    });
  }

  async deleteAdvanceRepaymentsForEntries(
    _ctx: OrgContext,
    payrollEntryIds: readonly string[],
    tx?: TransactionScope,
  ): Promise<void> {
    if (payrollEntryIds.length === 0) return;
    const db = this.uow.resolveExecutor(tx);
    await db.advanceRepayment.deleteMany({
      where: { payrollEntryId: { in: [...payrollEntryIds] } },
    });
  }
}
