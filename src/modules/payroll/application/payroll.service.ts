import type {
  AdjustPayrollEntryRequest,
  CreateEmployeeAdvanceRequest,
  CreatePayrollPolicyRequest,
  CreatePayrollRunRequest,
  CreateSalaryComponentRequest,
  EmployeeAdvanceDto,
  PayrollEntryDto,
  PayrollPolicyDto,
  PayrollRunDetailDto,
  PayrollRunDto,
  PayrollTransitionRequest,
  PayslipDto,
  RecordSalaryPaymentRequest,
  SalaryComponentDto,
  SalaryPaymentDto,
  UpdatePayrollPolicyRequest,
} from '@shared/contracts';
import {
  AppError,
  asLocalDate,
  authorizeAnyPermission,
  authorizePermission,
  formatMoneyFromMinor,
  hasPermission,
  type Clock,
  type IdGenerator,
  type OrgContext,
} from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type UnitOfWork,
} from '@shared/persistence';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import type { AttendanceRepository } from '@modules/attendance/repository/attendance.repository';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { Employee } from '@modules/employee/domain/employee';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type { LeaveRepository } from '@modules/leave/repository/leave.repository';
import type { NotificationDispatcherPort } from '@modules/notification/application/ports';
import {
  advanceYearMonth,
  canTransitionPayrollRun,
  compareYearMonth,
  derivePaymentSettlementStatus,
  formatYearMonth,
  parseYearMonthFromLocalDate,
  type AdvanceRepayment,
  type EmployeeAdvance,
  type PayrollEntry,
  type PayrollEntryLineItem,
  type PayrollPolicy,
  type PayrollRun,
  type PayrollRunStatus,
  type Payslip,
  type SalaryComponent,
  type SalaryPayment,
} from '../domain/payroll';
import {
  buildPeriodBounds,
  calculateEmployeePayrollEntry,
  enumeratePeriodDates,
  extractPolicyConfig,
  summarizeAttendanceForPayroll,
  type ManualAdjustmentInput,
} from '../domain/payroll-calculator';
import { generatePayslipPdfBytes } from '../domain/payslip-pdf';
import type { PayrollRepository } from '../repository/payroll.repository';

export class PayrollService {
  constructor(
    private readonly payrollRepo: PayrollRepository,
    private readonly employeeRepo: EmployeeRepository,
    private readonly companyRepo: CompanyStructureRepository,
    private readonly attendanceRepo: AttendanceRepository,
    private readonly leaveRepo: LeaveRepository,
    private readonly uow: UnitOfWork,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly notifications?: NotificationDispatcherPort,
  ) {}

  async listPolicies(ctx: OrgContext): Promise<readonly PayrollPolicyDto[]> {
    authorizeAnyPermission(ctx, ['payroll:manage', 'payroll:read_all', 'org:settings:read'], 'Only authorised staff may view payroll policies.');
    const list = await this.payrollRepo.listPolicies(ctx);
    return list.map((p) => this.toPolicyDto(p));
  }

  async createPolicy(ctx: OrgContext, input: CreatePayrollPolicyRequest): Promise<PayrollPolicyDto> {
    authorizeAnyPermission(ctx, ['payroll:manage', 'org:settings:write'], 'Only Owner or Admin may configure payroll policies.');

    const now = this.clock.now();
    const existing = await this.payrollRepo.listPolicies(ctx);
    const policy: PayrollPolicy = {
      id: this.ids.nextId(),
      name: input.name,
      payCycleAnchorDay: input.payCycleAnchorDay,
      paydayOffsetDays: input.paydayOffsetDays,
      prorationBasis: input.prorationBasis,
      roundingMode: input.roundingMode,
      countHolidaysAsPayable: input.countHolidaysAsPayable,
      countPaidLeaveAsPayable: input.countPaidLeaveAsPayable,
      countWeeklyOffsAsPayable: input.countWeeklyOffsAsPayable,
      autoDeductApprovedAdvances: input.autoDeductApprovedAdvances,
      statutoryConfigJson: {
        unmarkedDaysAsPresent: input.unmarkedDaysAsPresent,
      },
      isDefault: input.isDefault,
      isActive: true,
      effectiveFrom: input.effectiveFrom as PayrollPolicy['effectiveFrom'],
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (input.isDefault) {
        for (const prev of existing.filter((p) => p.isDefault)) {
          await this.payrollRepo.savePolicy(
            ctx,
            { ...prev, isDefault: false, version: prev.version + 1, updatedAt: now },
            prev.version,
            tx,
          );
        }
      }
      await this.payrollRepo.savePolicy(ctx, policy, undefined, tx);
      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_POLICY_CREATED',
          entityType: 'PayrollPolicy',
          entityId: policy.id,
        afterJson: {
          name: policy.name,
          prorationBasis: policy.prorationBasis,
          countHolidaysAsPayable: policy.countHolidaysAsPayable,
          countPaidLeaveAsPayable: policy.countPaidLeaveAsPayable,
          countWeeklyOffsAsPayable: policy.countWeeklyOffsAsPayable,
        },
        },
        tx,
      );
    });

    return this.toPolicyDto(policy);
  }

  async updatePolicy(
    ctx: OrgContext,
    policyId: string,
    input: UpdatePayrollPolicyRequest,
  ): Promise<PayrollPolicyDto> {
    authorizeAnyPermission(ctx, ['payroll:manage', 'org:settings:write'], 'Only Owner or Admin may update payroll policies.');

    const existing = await this.payrollRepo.findPolicyById(ctx, policyId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Payroll policy not found.');
    }

    const now = this.clock.now();
    const prevOpts = extractPolicyConfig(existing);
    const updated: PayrollPolicy = {
      ...existing,
      name: input.name ?? existing.name,
      payCycleAnchorDay: input.payCycleAnchorDay ?? existing.payCycleAnchorDay,
      paydayOffsetDays: input.paydayOffsetDays ?? existing.paydayOffsetDays,
      prorationBasis: input.prorationBasis ?? existing.prorationBasis,
      roundingMode: input.roundingMode ?? existing.roundingMode,
      countHolidaysAsPayable: input.countHolidaysAsPayable ?? existing.countHolidaysAsPayable,
      countPaidLeaveAsPayable: input.countPaidLeaveAsPayable ?? existing.countPaidLeaveAsPayable,
      countWeeklyOffsAsPayable: input.countWeeklyOffsAsPayable ?? existing.countWeeklyOffsAsPayable,
      autoDeductApprovedAdvances:
        input.autoDeductApprovedAdvances ?? existing.autoDeductApprovedAdvances,
      statutoryConfigJson: {
        ...existing.statutoryConfigJson,
        unmarkedDaysAsPresent:
          input.unmarkedDaysAsPresent !== undefined
            ? input.unmarkedDaysAsPresent
            : prevOpts.unmarkedDaysAsPresent,
      },
      isDefault: input.isDefault ?? existing.isDefault,
      version: existing.version + 1,
      updatedAt: now,
    };

    const allPolicies = await this.payrollRepo.listPolicies(ctx);
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (input.isDefault) {
        for (const other of allPolicies.filter((p) => p.isDefault && p.id !== existing.id)) {
          await this.payrollRepo.savePolicy(
            ctx,
            { ...other, isDefault: false, version: other.version + 1, updatedAt: now },
            other.version,
            tx,
          );
        }
      }
      await this.payrollRepo.savePolicy(ctx, updated, input.expectedVersion, tx);
      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_POLICY_UPDATED',
          entityType: 'PayrollPolicy',
          entityId: updated.id,
          afterJson: {
            prorationBasis: updated.prorationBasis,
            countHolidaysAsPayable: updated.countHolidaysAsPayable,
            countPaidLeaveAsPayable: updated.countPaidLeaveAsPayable,
            countWeeklyOffsAsPayable: updated.countWeeklyOffsAsPayable,
            statutoryConfigJson: updated.statutoryConfigJson,
          },
        },
        tx,
      );
    });

    return this.toPolicyDto(updated);
  }

  async listSalaryComponents(ctx: OrgContext): Promise<readonly SalaryComponentDto[]> {
    authorizeAnyPermission(ctx, ['payroll:manage', 'payroll:read_all', 'employee:salary:read_all'], 'Only authorised staff may view salary components.');
    const list = await this.payrollRepo.listSalaryComponents(ctx);
    return list.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      category: c.category,
      calcType: c.calcType,
      defaultBasisPoints: c.defaultBasisPoints,
      isProrated: c.isProrated,
      isTaxable: c.isTaxable,
      displayOrder: c.displayOrder,
      isActive: c.isActive,
    }));
  }

  async createSalaryComponent(
    ctx: OrgContext,
    input: CreateSalaryComponentRequest,
  ): Promise<SalaryComponentDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may create salary components.');

    const existing = await this.payrollRepo.listSalaryComponents(ctx);
    if (existing.some((c) => c.code === input.code)) {
      throw new AppError('CONFLICT', `Salary component code "${input.code}" already exists.`);
    }

    const now = this.clock.now();
    const component: SalaryComponent = {
      id: this.ids.nextId(),
      code: input.code,
      name: input.name,
      category: input.category,
      calcType: input.calcType,
      defaultBasisPoints: input.defaultBasisPoints ?? null,
      isProrated: input.isProrated,
      isTaxable: input.isTaxable,
      displayOrder: input.displayOrder,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.payrollRepo.saveSalaryComponent(ctx, component, tx);
      await this.audit.record(
        ctx,
        {
          action: 'SALARY_COMPONENT_CREATED',
          entityType: 'SalaryComponent',
          entityId: component.id,
          afterJson: { code: component.code, name: component.name, category: component.category },
        },
        tx,
      );
    });

    return {
      id: component.id,
      code: component.code,
      name: component.name,
      category: component.category,
      calcType: component.calcType,
      defaultBasisPoints: component.defaultBasisPoints,
      isProrated: component.isProrated,
      isTaxable: component.isTaxable,
      displayOrder: component.displayOrder,
      isActive: component.isActive,
    };
  }

  async listRuns(
    ctx: OrgContext,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<PayrollRunDto>> {
    authorizeAnyPermission(ctx, ['payroll:manage', 'payroll:read_all'], 'Only Owner or Admin may access payroll runs.');

    const [page, policies, allPayments] = await Promise.all([
      this.payrollRepo.listRuns(ctx, pagination),
      this.payrollRepo.listPolicies(ctx),
      this.payrollRepo.listSalaryPayments(ctx, {}),
    ]);

    const policyMap = new Map(policies.map((p) => [p.id, p]));
    const paidByRun = new Map<string, bigint>();
    for (const p of allPayments) {
      if (p.status === 'PAID') {
        paidByRun.set(p.payrollRunId, (paidByRun.get(p.payrollRunId) ?? 0n) + p.amountMinor);
      }
    }

    return buildPaginatedResult(
      page.items.map((r) => this.toRunDto(r, paidByRun.get(r.id) ?? 0n, policyMap.get(r.policyId))),
      page.totalItems,
      page.page,
      page.pageSize,
    );
  }

  async getRunDetail(ctx: OrgContext, runId: string): Promise<PayrollRunDetailDto> {
    authorizeAnyPermission(ctx, ['payroll:manage', 'payroll:read_all'], 'Only Owner or Admin may inspect payroll run details.');

    const run = await this.payrollRepo.findRunById(ctx, runId);
    if (!run) {
      throw new AppError('NOT_FOUND', 'Payroll run not found.');
    }

    const [policy, entries, payments, employeesPage] = await Promise.all([
      this.payrollRepo.findPolicyById(ctx, run.policyId),
      this.payrollRepo.listEntriesForRun(ctx, run.id),
      this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: run.id }),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
    ]);

    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));
    const paidByEntry = new Map<string, bigint>();
    let totalPaidForRun = 0n;

    for (const p of payments) {
      if (p.status === 'PAID') {
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        totalPaidForRun += p.amountMinor;
      }
    }

    const isFinalized = run.status === 'FINALIZED' || run.status === 'PAID';
    const entryDtos: PayrollEntryDto[] = [...entries]
      .sort((a, b) => {
        const ea = empMap.get(a.employeeId)?.employeeCode ?? '';
        const eb = empMap.get(b.employeeId)?.employeeCode ?? '';
        return ea.localeCompare(eb);
      })
      .map((e) => this.toEntryDto(e, paidByEntry.get(e.id) ?? 0n, isFinalized, empMap.get(e.employeeId)));

    return {
      run: this.toRunDto(run, totalPaidForRun, policy),
      entries: entryDtos,
      payments: payments.map((p) => this.toPaymentDto(p, empMap.get(p.employeeId), run)),
    };
  }

  async createAndCalculateRun(
    ctx: OrgContext,
    input: CreatePayrollRunRequest,
  ): Promise<PayrollRunDetailDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may generate payroll runs.');

    const existingActive = await this.payrollRepo.findActiveRunByPeriod(
      ctx,
      input.year,
      input.month,
    );
    if (existingActive) {
      throw new AppError(
        'CONFLICT',
        `An active payroll run already exists for ${input.year}-${String(input.month).padStart(2, '0')}.`,
      );
    }

    const [policy, settings] = await Promise.all([
      input.policyId
        ? this.payrollRepo.findPolicyById(ctx, input.policyId)
        : this.payrollRepo.findDefaultPolicy(ctx),
      this.companyRepo.getOrganisationSettings(),
    ]);
    if (!policy) {
      throw new AppError('VALIDATION_ERROR', 'No active payroll policy found.');
    }

    const { periodStart, periodEnd } = buildPeriodBounds(input.year, input.month);
    const currency = (input.currency ?? settings?.currency ?? 'INR').toUpperCase();
    const now = this.clock.now();

    const draftRun: PayrollRun = {
      id: this.ids.nextId(),
      policyId: policy.id,
      year: input.year,
      month: input.month,
      periodStart,
      periodEnd,
      currency,
      status: 'DRAFT',
      employeeCount: 0,
      totalGrossMinor: 0n,
      totalDeductionsMinor: 0n,
      totalNetMinor: 0n,
      finalizedAt: null,
      finalizedByUserId: null,
      paidAt: null,
      voidReason: null,
      version: 1,
      createdByUserId: ctx.actorUserId,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.payrollRepo.saveRun(ctx, draftRun, undefined, tx);
      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_RUN_CREATED',
          entityType: 'PayrollRun',
          entityId: draftRun.id,
          afterJson: { year: input.year, month: input.month, policyId: policy.id, currency },
        },
        tx,
      );
    });

    if (input.autoCalculate !== false) {
      return this.recalculateRun(ctx, draftRun.id, { expectedVersion: draftRun.version });
    }

    return this.getRunDetail(ctx, draftRun.id);
  }

  async recalculateRun(
    ctx: OrgContext,
    runId: string,
    input: { expectedVersion: number },
  ): Promise<PayrollRunDetailDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may calculate payroll runs.');

    const run = await this.payrollRepo.findRunById(ctx, runId);
    if (!run) {
      throw new AppError('NOT_FOUND', 'Payroll run not found.');
    }
    if (!canTransitionPayrollRun(run.status, 'CALCULATED')) {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        `Payroll run in status ${run.status} cannot be recalculated.`,
      );
    }

    const policy = await this.payrollRepo.findPolicyById(ctx, run.policyId);
    if (!policy) {
      throw new AppError('NOT_FOUND', 'Configured payroll policy not found.');
    }

    const [
      settings,
      allEmployeesPage,
      components,
      holidays,
      leaveTypes,
      existingEntries,
      advancesPage,
    ] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
      this.payrollRepo.listSalaryComponents(ctx),
      this.companyRepo.listHolidaysInRange(ctx, run.periodStart, run.periodEnd),
      this.leaveRepo.listLeaveTypes(ctx),
      this.payrollRepo.listEntriesForRun(ctx, run.id),
      this.payrollRepo.listAdvances(ctx, {}, { page: 1, pageSize: 1000 }),
    ]);

    const periodDates = enumeratePeriodDates(run.periodStart, run.periodEnd);
    const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
    const weeklyOffDays = settings?.weeklyOffDays ?? [0];
    const componentsById = new Map(components.map((c) => [c.id, c]));
    const leaveTypesById = new Map(leaveTypes.map((lt) => [lt.id, lt]));

    // Collect existing manual non-advance adjustments so preview recalculation keeps admin bonuses/deductions
    const existingAdjustmentsByEmp = new Map<string, ManualAdjustmentInput[]>();
    for (const oldEntry of existingEntries) {
      const manualItems: ManualAdjustmentInput[] = oldEntry.lineItems
        .filter((li) => li.isAdjustment && li.code !== 'ADV_REC' && (li.category === 'EARNING' || li.category === 'DEDUCTION'))
        .map((li) => ({
          code: li.code,
          name: li.name,
          category: li.category as 'EARNING' | 'DEDUCTION',
          amountMinor: li.amountMinor,
          notes: li.notes,
        }));
      if (manualItems.length > 0) {
        existingAdjustmentsByEmp.set(oldEntry.employeeId, manualItems);
      }
    }

    // Batch check any already-deducted advances in finalized runs matching the same period to guarantee zero double deduction
    const runsPage = await this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 });
    const samePeriodFinalizedRunIds = runsPage.items
      .filter(
        (r) =>
          r.id !== run.id &&
          r.year === run.year &&
          r.month === run.month &&
          (r.status === 'FINALIZED' || r.status === 'PAID'),
      )
      .map((r) => r.id);

    const alreadyDeductedAdvanceIds = new Set<string>();
    const otherPeriodEntries =
      samePeriodFinalizedRunIds.length > 0
        ? await this.payrollRepo.listEntriesForRuns(ctx, samePeriodFinalizedRunIds)
        : [];
    const candidateRepEntryIds = [
      ...otherPeriodEntries.map((oe) => oe.id),
      ...existingEntries.map((e) => e.id),
    ];
    if (candidateRepEntryIds.length > 0) {
      const existingReps = await this.payrollRepo.listAdvanceRepaymentsForEntries(
        ctx,
        candidateRepEntryIds,
      );
      existingReps.forEach((rep) => alreadyDeductedAdvanceIds.add(rep.advanceId));
    }

    // Filter employees eligible during this payroll period
    const eligibleEmployees = allEmployeesPage.items.filter((emp) => {
      if (emp.joiningDate > run.periodEnd) return false;
      if (emp.terminationDate && emp.terminationDate < run.periodStart) return false;
      if (emp.status === 'INVITED' || emp.status === 'SUSPENDED') return false;
      if (emp.status === 'TERMINATED' && !emp.terminationDate) return false;
      return true;
    });

    const eligibleIds = eligibleEmployees.map((e) => e.id);
    const [packagesByEmp, allAttPage, allApprovedLeavesPage] =
      eligibleIds.length > 0
        ? await Promise.all([
            this.employeeRepo.listEffectiveSalaryPackagesMap(ctx, eligibleIds, run.periodEnd),
            this.attendanceRepo.listRecords(
              ctx,
              { fromDate: run.periodStart, toDate: run.periodEnd },
              { page: 1, pageSize: 10000 },
            ),
            this.leaveRepo.listRequests(
              ctx,
              { status: 'APPROVED' },
              { page: 1, pageSize: 5000 },
            ),
          ])
        : [
            new Map(),
            { items: [] },
            { items: [] },
          ];

    const attendanceByEmp = new Map<string, (typeof allAttPage.items)[number][]>();
    for (const rec of allAttPage.items) {
      const list = attendanceByEmp.get(rec.employeeId);
      if (list) list.push(rec);
      else attendanceByEmp.set(rec.employeeId, [rec]);
    }

    const paidLeaveIdsByEmp = new Map<string, Set<string>>();
    const halfDayLeaveIdsByEmp = new Map<string, Set<string>>();
    for (const lr of allApprovedLeavesPage.items) {
      if (leaveTypesById.get(lr.leaveTypeId)?.isPaid) {
        let set = paidLeaveIdsByEmp.get(lr.employeeId);
        if (!set) {
          set = new Set<string>();
          paidLeaveIdsByEmp.set(lr.employeeId, set);
        }
        set.add(lr.id);
      }
      if (lr.halfDayPortion !== 'NONE') {
        let hSet = halfDayLeaveIdsByEmp.get(lr.employeeId);
        if (!hSet) {
          hSet = new Set<string>();
          halfDayLeaveIdsByEmp.set(lr.employeeId, hSet);
        }
        hSet.add(lr.id);
      }
    }

    const now = this.clock.now();
    const newEntries: PayrollEntry[] = [];
    let totalGrossMinor = 0n;
    let totalDeductionsMinor = 0n;
    let totalNetMinor = 0n;

    for (const emp of eligibleEmployees) {
      const pkg = packagesByEmp.get(emp.id) ?? null;
      const empAttRecords = attendanceByEmp.get(emp.id) ?? [];
      const paidLeaveRequestIds = paidLeaveIdsByEmp.get(emp.id) ?? new Set<string>();
      const leaveHalfDayRequestIds = halfDayLeaveIdsByEmp.get(emp.id) ?? new Set<string>();

      const attendanceSummary = summarizeAttendanceForPayroll({
        periodDates,
        joiningDate: emp.joiningDate,
        terminationDate: emp.terminationDate,
        records: empAttRecords,
        paidLeaveRequestIds,
        leaveHalfDayRequestIds,
        weeklyOffDays,
        holidayDates,
        policy,
      });

      const empAdvances = advancesPage.items.filter(
        (a) =>
          a.employeeId === emp.id &&
          a.status !== 'DEDUCTED' &&
          a.remainingBalanceMinor > 0n &&
          compareYearMonth(a.applicableYear, a.applicableMonth, run.year, run.month) <= 0,
      );

      const entryId =
        existingEntries.find((e) => e.employeeId === emp.id)?.id ?? this.ids.nextId();

      const calc = calculateEmployeePayrollEntry({
        payrollEntryId: entryId,
        runYear: run.year,
        runMonth: run.month,
        employee: emp,
        salaryPackage: pkg,
        componentsById,
        policy,
        attendance: attendanceSummary,
        eligibleAdvances: empAdvances,
        alreadyDeductedAdvanceIds,
        manualAdjustments: existingAdjustmentsByEmp.get(emp.id),
        generateId: () => this.ids.nextId(),
      });

      totalGrossMinor += calc.grossEarningsMinor;
      totalDeductionsMinor += calc.totalDeductionsMinor;
      totalNetMinor += calc.netPayMinor;

      newEntries.push({
        id: entryId,
        payrollRunId: run.id,
        employeeId: emp.id,
        salaryPackageId: calc.salaryPackageId,
        monthlySalaryMinor: calc.monthlySalaryMinor,
        dailySalaryMinor: calc.dailySalaryMinor,
        periodDaysHalf: calc.periodDaysHalf,
        presentDays: calc.presentDays,
        halfDays: calc.halfDays,
        absentDays: calc.absentDays,
        paidLeaveDaysHalf: calc.paidLeaveDaysHalf,
        unpaidLeaveDaysHalf: calc.unpaidLeaveDaysHalf,
        holidayDays: calc.holidayDays,
        payableDaysHalf: calc.payableDaysHalf,
        lopDaysHalf: calc.lopDaysHalf,
        attendanceSalaryMinor: calc.attendanceSalaryMinor,
        bonusMinor: calc.bonusMinor,
        grossEarningsMinor: calc.grossEarningsMinor,
        totalDeductionsMinor: calc.totalDeductionsMinor,
        employerContribMinor: calc.employerContribMinor,
        advanceDeductedMinor: calc.advanceDeductedMinor,
        otherDeductionsMinor: calc.otherDeductionsMinor,
        netPayMinor: calc.netPayMinor,
        warningsJson: calc.warnings.length > 0 ? calc.warnings : null,
        lineItems: calc.lineItems,
        createdAt: now,
        updatedAt: now,
      });
    }

    const updatedRun: PayrollRun = {
      ...run,
      status: 'CALCULATED',
      employeeCount: newEntries.length,
      totalGrossMinor,
      totalDeductionsMinor,
      totalNetMinor,
      version: run.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.payrollRepo.saveEntriesForRun(ctx, run.id, newEntries, tx);
      await this.payrollRepo.saveRun(ctx, updatedRun, input.expectedVersion, tx);
      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_RUN_CALCULATED',
          entityType: 'PayrollRun',
          entityId: run.id,
          afterJson: {
            employeeCount: newEntries.length,
            totalGrossMinor: Number(totalGrossMinor),
            totalDeductionsMinor: Number(totalDeductionsMinor),
            totalNetMinor: Number(totalNetMinor),
          },
        },
        tx,
      );
    });

    return this.getRunDetail(ctx, run.id);
  }

  async addEntryAdjustment(
    ctx: OrgContext,
    entryId: string,
    input: AdjustPayrollEntryRequest,
  ): Promise<PayrollRunDetailDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may add payroll bonuses or deductions.');

    const entry = await this.payrollRepo.findEntryById(ctx, entryId);
    if (!entry) {
      throw new AppError('NOT_FOUND', 'Payroll entry not found.');
    }

    const run = await this.payrollRepo.findRunById(ctx, entry.payrollRunId);
    if (!run) {
      throw new AppError('NOT_FOUND', 'Parent payroll run not found.');
    }

    if (
      run.status === 'APPROVED' ||
      run.status === 'FINALIZED' ||
      run.status === 'PAID' ||
      run.status === 'VOIDED'
    ) {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        `Cannot modify entries while payroll run is ${run.status}.`,
      );
    }

    const now = this.clock.now();
    const newItem: PayrollEntryLineItem = {
      id: this.ids.nextId(),
      payrollEntryId: entry.id,
      componentId: null,
      code: input.code,
      name: input.name,
      category: input.category,
      amountMinor: BigInt(input.amountMinor),
      isAdjustment: true,
      notes: input.notes ?? null,
    };

    const nextLines = [...entry.lineItems, newItem];
    const bonusMinor = nextLines
      .filter((l) => l.category === 'EARNING' && l.isAdjustment)
      .reduce((s, l) => s + l.amountMinor, 0n);
    const otherDeductionsMinor = nextLines
      .filter((l) => l.category === 'DEDUCTION' && l.code !== 'ADV_REC')
      .reduce((s, l) => s + l.amountMinor, 0n);
    const grossEarningsMinor = nextLines
      .filter((l) => l.category === 'EARNING')
      .reduce((s, l) => s + l.amountMinor, 0n);
    const totalDeductionsMinor = nextLines
      .filter((l) => l.category === 'DEDUCTION')
      .reduce((s, l) => s + l.amountMinor, 0n);
    const netPayMinor = grossEarningsMinor - totalDeductionsMinor;

    const warnings = [...(entry.warningsJson ?? [])].filter(
      (w) => w !== 'Total deductions exceed gross earnings.',
    );
    if (netPayMinor < 0n) {
      warnings.push('Total deductions exceed gross earnings.');
    }

    const updatedEntry: PayrollEntry = {
      ...entry,
      bonusMinor,
      otherDeductionsMinor,
      grossEarningsMinor,
      totalDeductionsMinor,
      netPayMinor,
      warningsJson: warnings.length > 0 ? warnings : null,
      lineItems: nextLines,
      updatedAt: now,
    };

    const allEntries = await this.payrollRepo.listEntriesForRun(ctx, run.id);
    const mergedEntries = allEntries.map((e) => (e.id === entry.id ? updatedEntry : e));
    const runTotalGross = mergedEntries.reduce((s, e) => s + e.grossEarningsMinor, 0n);
    const runTotalDed = mergedEntries.reduce((s, e) => s + e.totalDeductionsMinor, 0n);
    const runTotalNet = runTotalGross - runTotalDed;

    const updatedRun: PayrollRun = {
      ...run,
      totalGrossMinor: runTotalGross,
      totalDeductionsMinor: runTotalDed,
      totalNetMinor: runTotalNet,
      version: run.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.payrollRepo.saveEntry(ctx, updatedEntry, tx);
      await this.payrollRepo.saveRun(ctx, updatedRun, run.version, tx);
      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_ENTRY_ADJUSTED',
          entityType: 'PayrollEntry',
          entityId: entry.id,
          afterJson: {
            code: input.code,
            name: input.name,
            category: input.category,
            amountMinor: input.amountMinor,
            netPayMinor: Number(netPayMinor),
          },
        },
        tx,
      );
    });

    return this.getRunDetail(ctx, run.id);
  }

  async transitionRun(
    ctx: OrgContext,
    runId: string,
    targetStatus: PayrollRunStatus,
    input: PayrollTransitionRequest,
  ): Promise<PayrollRunDetailDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may approve or finalize payroll runs.');

    const run = await this.payrollRepo.findRunById(ctx, runId);
    if (!run) {
      throw new AppError('NOT_FOUND', 'Payroll run not found.');
    }
    if (!canTransitionPayrollRun(run.status, targetStatus)) {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        `Cannot transition payroll run from ${run.status} to ${targetStatus}.`,
      );
    }

    if (targetStatus === 'CALCULATED') {
      return this.recalculateRun(ctx, run.id, { expectedVersion: input.expectedVersion });
    }

    const now = this.clock.now();

    if (targetStatus === 'FINALIZED') {
      const [
        settings,
        policy,
        structure,
        entries,
        employeesPage,
        holidays,
        leaveTypes,
        runsPage,
        allAdvancesPage,
      ] = await Promise.all([
        this.companyRepo.getOrganisationSettings(),
        this.payrollRepo.findPolicyById(ctx, run.policyId),
        this.companyRepo.listBranches(ctx).then(async (branches) => ({
          branches,
          departments: await this.companyRepo.listDepartments(ctx),
          designations: await this.companyRepo.listDesignations(ctx),
        })),
        this.payrollRepo.listEntriesForRun(ctx, run.id),
        this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
        this.companyRepo.listHolidaysInRange(ctx, run.periodStart, run.periodEnd),
        this.leaveRepo.listLeaveTypes(ctx),
        this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
        this.payrollRepo.listAdvances(ctx, {}, { page: 1, pageSize: 1000 }),
      ]);

      if (!settings || !policy) {
        throw new AppError('NOT_FOUND', 'Organisation settings or payroll policy missing.');
      }
      if (entries.length === 0) {
        throw new AppError('BUSINESS_RULE_VIOLATION', 'Cannot finalize an empty payroll run.');
      }

      const hasNegativeNet = entries.some((e) => e.netPayMinor < 0n);
      if (hasNegativeNet && !input.acknowledgeWarnings) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'One or more employees have negative net payable; acknowledge warnings to finalize.',
        );
      }

      const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));
      const deptMap = new Map(structure.departments.map((d) => [d.id, d.name]));
      const desigMap = new Map(structure.designations.map((d) => [d.id, d.title]));
      const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
      const weeklyOffDays = settings.weeklyOffDays ?? [0];
      const leaveTypesById = new Map(leaveTypes.map((lt) => [lt.id, lt]));
      const periodDates = enumeratePeriodDates(run.periodStart, run.periodEnd);
      const mm = String(run.month).padStart(2, '0');
      const prefix = settings?.payslipPrefix ?? 'PS';

      const [
        allPeriodAttendancePage,
        approvedLeavesPage,
      ] = await Promise.all([
        this.attendanceRepo.listRecords(
          ctx,
          { fromDate: run.periodStart, toDate: run.periodEnd },
          { page: 1, pageSize: 10000 },
        ),
        this.leaveRepo.listRequests(
          ctx,
          { status: 'APPROVED' },
          { page: 1, pageSize: 5000 },
        ),
      ]);

      const attendanceByEmp = new Map<string, (typeof allPeriodAttendancePage.items)[number][]>();
      for (const rec of allPeriodAttendancePage.items) {
        const list = attendanceByEmp.get(rec.employeeId);
        if (list) list.push(rec);
        else attendanceByEmp.set(rec.employeeId, [rec]);
      }

      const paidLeaveIdsByEmp = new Map<string, Set<string>>();
      const halfDayLeaveIdsByEmp = new Map<string, Set<string>>();
      for (const lr of approvedLeavesPage.items) {
        if (leaveTypesById.get(lr.leaveTypeId)?.isPaid) {
          let set = paidLeaveIdsByEmp.get(lr.employeeId);
          if (!set) {
            set = new Set<string>();
            paidLeaveIdsByEmp.set(lr.employeeId, set);
          }
          set.add(lr.id);
        }
        if (lr.halfDayPortion !== 'NONE') {
          let hSet = halfDayLeaveIdsByEmp.get(lr.employeeId);
          if (!hSet) {
            hSet = new Set<string>();
            halfDayLeaveIdsByEmp.set(lr.employeeId, hSet);
          }
          hSet.add(lr.id);
        }
      }

      const referencedAdvanceIds = Array.from(
        new Set(
          entries.flatMap((entry) =>
            entry.lineItems
              .filter((li) => li.code === 'ADV_REC' && li.category === 'DEDUCTION' && li.amountMinor > 0n)
              .map((li) => (li.notes?.startsWith('ADV:') ? li.notes.slice(4) : null))
              .filter((id): id is string => Boolean(id)),
          ),
        ),
      );

      const finalizedPeriodKeys = new Set<string>(
        runsPage.items
          .filter((r) => r.status === 'FINALIZED' || r.status === 'PAID')
          .map((r) => formatYearMonth(r.year, r.month)),
      );
      finalizedPeriodKeys.add(formatYearMonth(run.year, run.month));

      let carryPeriod = advanceYearMonth(run.year, run.month);
      for (
        let i = 0;
        i < 24 && finalizedPeriodKeys.has(formatYearMonth(carryPeriod.year, carryPeriod.month));
        i++
      ) {
        carryPeriod = advanceYearMonth(carryPeriod.year, carryPeriod.month);
      }

      const advanceDetailsById = new Map<
        string,
        { advanceDate: string; paymentMethod: string; referenceNumber: string | null }
      >();

      await this.uow.runInOrgTransaction(ctx, async (tx) => {
        // 1) Settle Advance Recoveries atomically with batched duplicate check & advance lookup inside tx
        const existingReps = await this.payrollRepo.listAdvanceRepaymentsForEntries(
          ctx,
          entries.map((e) => e.id),
          tx,
        );
        if (existingReps.length > 0) {
          const dupEntryId = existingReps[0]!.payrollEntryId ?? run.id;
          throw new AppError(
            'CONFLICT',
            `Duplicate advance deduction already exists for payroll entry ${dupEntryId}.`,
          );
        }

        const loadedAdvances = await this.payrollRepo.listAdvancesByIds(ctx, referencedAdvanceIds, tx);
        const advanceById = new Map(loadedAdvances.map((adv) => [adv.id, adv]));
        const touchedAdvanceIds = new Set<string>();

        for (const entry of entries) {
          const advItems = entry.lineItems.filter(
            (li) => li.code === 'ADV_REC' && li.category === 'DEDUCTION' && li.amountMinor > 0n,
          );
          for (const advLi of advItems) {
            const match = advLi.notes?.startsWith('ADV:') ? advLi.notes.slice(4) : null;
            if (!match) continue;
            const adv = advanceById.get(match);
            if (!adv) {
              throw new AppError('NOT_FOUND', `Referenced salary advance ${match} not found.`);
            }
            if (adv.remainingBalanceMinor < advLi.amountMinor) {
              throw new AppError(
                'CONFLICT',
                `Advance ${adv.id.slice(0, 8)} remaining balance (${Number(adv.remainingBalanceMinor)}) is below scheduled deduction (${Number(advLi.amountMinor)}).`,
              );
            }

            const nextRemaining = adv.remainingBalanceMinor - advLi.amountMinor;
            const nextStatus =
              nextRemaining === 0n ? ('DEDUCTED' as const) : ('PARTIALLY_RECOVERED' as const);
            const nextAdvance: EmployeeAdvance = {
              ...adv,
              remainingBalanceMinor: nextRemaining,
              status: nextStatus,
              applicableYear: nextRemaining === 0n ? run.year : carryPeriod.year,
              applicableMonth: nextRemaining === 0n ? run.month : carryPeriod.month,
              deductedAt: nextRemaining === 0n ? now : adv.deductedAt,
              version: adv.version + 1,
              updatedAt: now,
            };
            await this.payrollRepo.saveAdvance(
              ctx,
              nextAdvance,
              adv.version,
              tx,
            );
            advanceById.set(adv.id, nextAdvance);
            touchedAdvanceIds.add(adv.id);
            advanceDetailsById.set(adv.id, {
              advanceDate: adv.advanceDate,
              paymentMethod: adv.paymentMethod,
              referenceNumber: adv.referenceNumber,
            });

            const repayment: AdvanceRepayment = {
              id: this.ids.nextId(),
              advanceId: adv.id,
              employeeId: entry.employeeId,
              payrollEntryId: entry.id,
              currency: run.currency,
              amountMinor: advLi.amountMinor,
              repaidAt: now,
              notes:
                nextRemaining === 0n
                  ? `Full advance deduction (advance dated ${adv.advanceDate}) in ${run.year}-${mm}`
                  : `Partial advance deduction (advance dated ${adv.advanceDate}) in ${run.year}-${mm}; remaining ${Number(nextRemaining) / 100} carried to ${formatYearMonth(carryPeriod.year, carryPeriod.month)}`,
            };
            await this.payrollRepo.appendAdvanceRepayment(ctx, repayment, tx);
          }
        }

        // Roll forward any open advances assigned to <= finalized period that had 0 deduction (e.g. insufficient/zero salary)
        for (const adv of allAdvancesPage.items) {
          if (
            touchedAdvanceIds.has(adv.id) ||
            adv.status === 'DEDUCTED' ||
            adv.remainingBalanceMinor <= 0n ||
            compareYearMonth(adv.applicableYear, adv.applicableMonth, run.year, run.month) > 0
          ) {
            continue;
          }
          const carried: EmployeeAdvance = {
            ...adv,
            applicableYear: carryPeriod.year,
            applicableMonth: carryPeriod.month,
            status: adv.status === 'PARTIALLY_RECOVERED' ? 'PARTIALLY_RECOVERED' : 'OUTSTANDING',
            version: adv.version + 1,
            updatedAt: now,
          };
          await this.payrollRepo.saveAdvance(ctx, carried, adv.version, tx);
        }

        // 2) Create Immutable Payslip Snapshots
        const payslips: Payslip[] = [];
        for (const entry of entries) {
          const emp = empMap.get(entry.employeeId);
          if (!emp) continue;

          const paidLeaveRequestIds = paidLeaveIdsByEmp.get(emp.id) ?? new Set<string>();
          const leaveHalfDayRequestIds = halfDayLeaveIdsByEmp.get(emp.id) ?? new Set<string>();
          const attSummary = summarizeAttendanceForPayroll({
            periodDates,
            joiningDate: emp.joiningDate,
            terminationDate: emp.terminationDate,
            records: attendanceByEmp.get(emp.id) ?? [],
            paidLeaveRequestIds,
            leaveHalfDayRequestIds,
            weeklyOffDays,
            holidayDates,
            policy,
          });

          const empCodeClean = emp.employeeCode.replace(/[^A-Za-z0-9]/g, '');
          const payslipNumber = `${prefix}-${run.year}${mm}-${empCodeClean}`;

          payslips.push({
            id: this.ids.nextId(),
            payrollRunId: run.id,
            payrollEntryId: entry.id,
            employeeId: emp.id,
            year: run.year,
            month: run.month,
            payslipNumber,
            currency: run.currency,
            grossEarningsMinor: entry.grossEarningsMinor,
            totalDeductionsMinor: entry.totalDeductionsMinor,
            netPayMinor: entry.netPayMinor,
            snapshotJson: {
              companyName: settings.businessName,
              legalName: settings.legalName,
              taxId: settings.gstin,
              timezone: settings.timezone ?? ctx.orgTimezone,
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
              workEmail: emp.workEmail,
              departmentName: emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
              designationTitle: emp.designationId
                ? (desigMap.get(emp.designationId) ?? 'Staff')
                : 'Staff',
              bankAccountMasked: emp.bankAccountMasked,
              joiningDate: emp.joiningDate,
              period: `${run.year}-${mm}`,
              periodStart: run.periodStart,
              periodEnd: run.periodEnd,
              policyId: policy.id,
              policyName: policy.name,
              prorationBasis: 'FIXED_30_DAYS',
              divisorDays: 30,
              monthlySalaryMinor: Number(entry.monthlySalaryMinor),
              dailySalaryMinor: Number(entry.dailySalaryMinor),
              attendanceSalaryMinor: Number(entry.attendanceSalaryMinor),
              bonusMinor: Number(entry.bonusMinor),
              advanceDeductedMinor: Number(entry.advanceDeductedMinor),
              otherDeductionsMinor: Number(entry.otherDeductionsMinor),
              salaryPackageId: entry.salaryPackageId,
              periodDaysHalf: entry.periodDaysHalf,
              payableDaysHalf: entry.payableDaysHalf,
              lopDaysHalf: entry.lopDaysHalf,
              attendanceBreakdown: {
                presentDays: attSummary.presentDays,
                halfDays: attSummary.halfDays,
                absentDays: attSummary.absentDays,
                paidLeaveDays: attSummary.paidLeaveDaysHalf / 2,
                unpaidLeaveDays: attSummary.unpaidLeaveDaysHalf / 2,
                holidayDays: attSummary.holidayDays,
                weeklyOffsCount: attSummary.weeklyOffsCount,
              },
              lineItems: entry.lineItems.map((li) => ({
                id: li.id,
                code: li.code,
                name: li.name,
                category: li.category,
                amountMinor: Number(li.amountMinor),
                isAdjustment: li.isAdjustment,
                notes: li.notes,
              })),
              advanceDeductions: entry.lineItems
                .filter((li) => li.code === 'ADV_REC' && li.category === 'DEDUCTION' && li.amountMinor > 0n)
                .map((li) => {
                  const advId = li.notes?.startsWith('ADV:') ? li.notes.slice(4) : null;
                  const meta = advId ? advanceDetailsById.get(advId) : undefined;
                  return {
                    advanceId: advId,
                    advanceDate: meta?.advanceDate ?? null,
                    paymentMethod: meta?.paymentMethod ?? null,
                    referenceNumber: meta?.referenceNumber ?? null,
                    amountMinor: Number(li.amountMinor),
                  };
                }),
              grossEarningsMinor: Number(entry.grossEarningsMinor),
              totalDeductionsMinor: Number(entry.totalDeductionsMinor),
              employerContribMinor: Number(entry.employerContribMinor),
              netPayMinor: Number(entry.netPayMinor),
            },
            issuedAt: now,
          });
        }

        await this.payrollRepo.savePayslips(ctx, payslips, tx);

        if (this.notifications) {
          for (const slip of payslips) {
            await this.notifications.notifyPayslipPublished(
              ctx,
              {
                employeeId: slip.employeeId,
                payslipNumber: slip.payslipNumber,
                periodLabel: `${slip.year}-${String(slip.month).padStart(2, '0')}`,
                netPayFormatted: formatMoneyFromMinor(slip.netPayMinor, slip.currency),
                payrollRunId: run.id,
              },
              tx,
            );
          }
        }

        const finalizedRun: PayrollRun = {
          ...run,
          status: 'FINALIZED',
          finalizedAt: now,
          finalizedByUserId: ctx.actorUserId,
          version: run.version + 1,
          updatedAt: now,
        };
        await this.payrollRepo.saveRun(ctx, finalizedRun, input.expectedVersion, tx);

        await this.audit.record(
          ctx,
          {
            action: 'PAYROLL_RUN_FINALIZED',
            entityType: 'PayrollRun',
            entityId: run.id,
            beforeJson: { status: run.status },
            afterJson: {
              status: 'FINALIZED',
              payslipCount: payslips.length,
              totalNetMinor: Number(run.totalNetMinor),
            },
          },
          tx,
        );
      });

      return this.getRunDetail(ctx, run.id);
    }

    if (targetStatus === 'VOIDED' && !input.voidReason) {
      throw new AppError('VALIDATION_ERROR', 'Provide voidReason when voiding a payroll run.');
    }

    const nextRun: PayrollRun = {
      ...run,
      status: targetStatus,
      voidReason: targetStatus === 'VOIDED' ? (input.voidReason ?? null) : run.voidReason,
      version: run.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.payrollRepo.saveRun(ctx, nextRun, input.expectedVersion, tx);
      await this.audit.record(
        ctx,
        {
          action: `PAYROLL_RUN_${targetStatus}`,
          entityType: 'PayrollRun',
          entityId: run.id,
          beforeJson: { status: run.status },
          afterJson: { status: targetStatus, voidReason: nextRun.voidReason },
        },
        tx,
      );
    });

    return this.getRunDetail(ctx, run.id);
  }

  async recordSalaryPayment(
    ctx: OrgContext,
    input: RecordSalaryPaymentRequest,
  ): Promise<SalaryPaymentDto> {
    authorizePermission(ctx, 'payroll:payments:manage', 'Only Owner or Admin may record salary payments.');

    const paymentDate = asLocalDate(input.paymentDate);
    const trimmedIdem = input.idempotencyKey?.trim() || null;
    const referenceNumber = input.referenceNumber?.trim() || null;
    const remarks = input.remarks?.trim() || null;
    const now = this.clock.now();
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date(`${paymentDate}T12:00:00.000Z`);

    const result = await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (trimmedIdem) {
        const existingPayment = await this.payrollRepo.findSalaryPaymentByIdempotencyKey(
          ctx,
          trimmedIdem,
          tx,
        );
        if (existingPayment) {
          const [emp, existingRun] = await Promise.all([
            this.employeeRepo.findById(ctx, existingPayment.employeeId),
            this.payrollRepo.findRunById(ctx, existingPayment.payrollRunId, tx),
          ]);
          return {
            payment: existingPayment,
            emp: emp ?? undefined,
            run: existingRun ?? undefined,
          };
        }
      }

      const entry = await this.payrollRepo.findEntryById(ctx, input.payrollEntryId, tx);
      if (!entry) {
        throw new AppError('NOT_FOUND', 'Payroll entry not found.');
      }

      // Serialize concurrent payments targeting the same payroll entry row inside the DB transaction
      await this.payrollRepo.lockEntryForPayment(ctx, entry.id, tx);

      const run = await this.payrollRepo.findRunById(ctx, entry.payrollRunId, tx);
      if (!run) {
        throw new AppError('NOT_FOUND', 'Parent payroll run not found.');
      }
      if (run.status !== 'FINALIZED' && run.status !== 'PAID') {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'Salary payments can only be recorded after payroll finalization.',
        );
      }

      const [existingRunPayments, emp] = await Promise.all([
        this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: run.id }, tx),
        this.employeeRepo.findById(ctx, entry.employeeId),
      ]);

      const paidOnEntry = existingRunPayments
        .filter((p) => p.payrollEntryId === entry.id && p.status === 'PAID')
        .reduce((s, p) => s + p.amountMinor, 0n);

      const remainingEntry = entry.netPayMinor - paidOnEntry;
      if (remainingEntry <= 0n) {
        throw new AppError('CONFLICT', 'This salary entry is already paid in full.');
      }

      const payAmount = BigInt(input.amountMinor);
      if (payAmount <= 0n) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Salary payment amount must be greater than zero.',
        );
      }
      if (payAmount > remainingEntry) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          `Payment amount (${(Number(payAmount) / 100).toFixed(2)}) exceeds remaining unpaid salary balance (${(Number(remainingEntry) / 100).toFixed(2)}).`,
        );
      }

      const payment: SalaryPayment = {
        id: this.ids.nextId(),
        payrollRunId: run.id,
        payrollEntryId: entry.id,
        employeeId: entry.employeeId,
        currency: run.currency,
        amountMinor: payAmount,
        paymentDate,
        paymentMethod: input.paymentMethod,
        status: 'PAID',
        referenceNumber,
        remarks,
        paidAt,
        failureReason: null,
        processedByUserId: ctx.actorUserId,
        idempotencyKey: trimmedIdem,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };

      const paidAfterEntry = paidOnEntry + payAmount;
      const remainingAfterEntry = entry.netPayMinor - paidAfterEntry;
      const totalRunPaidAfter =
        existingRunPayments
          .filter((p) => p.status === 'PAID')
          .reduce((s, p) => s + p.amountMinor, 0n) + payAmount;
      const entrySettlementStatus = derivePaymentSettlementStatus(
        entry.netPayMinor,
        paidAfterEntry,
        true,
      );
      const runSettlementStatus = derivePaymentSettlementStatus(
        run.totalNetMinor,
        totalRunPaidAfter,
        true,
      );

      await this.payrollRepo.saveSalaryPayment(ctx, payment, undefined, tx);

      let updatedRun = run;
      if (totalRunPaidAfter >= run.totalNetMinor && run.status === 'FINALIZED') {
        updatedRun = {
          ...run,
          status: 'PAID',
          paidAt,
          version: run.version + 1,
          updatedAt: now,
        };
        await this.payrollRepo.saveRun(ctx, updatedRun, run.version, tx);
      }

      await this.audit.record(
        ctx,
        {
          action: 'SALARY_PAYMENT_RECORDED',
          entityType: 'SalaryPayment',
          entityId: payment.id,
          afterJson: {
            payrollRunId: run.id,
            period: formatYearMonth(run.year, run.month),
            payrollEntryId: entry.id,
            employeeId: entry.employeeId,
            paymentDate: payment.paymentDate,
            amountMinor: Number(payAmount),
            paymentMethod: payment.paymentMethod,
            referenceNumber: payment.referenceNumber,
            remarks: payment.remarks,
            paidBeforeMinor: Number(paidOnEntry),
            paidAfterMinor: Number(paidAfterEntry),
            remainingAfterMinor: Number(remainingAfterEntry),
            entrySettlementStatus,
            runSettlementStatus,
          },
        },
        tx,
      );

      if (this.notifications) {
        await this.notifications.notifySalaryPayment(
          ctx,
          {
            employeeId: entry.employeeId,
            amountFormatted: formatMoneyFromMinor(payAmount, run.currency),
            paymentMethod: payment.paymentMethod,
            referenceNumber: payment.referenceNumber,
            settlementStatus: entrySettlementStatus,
            payrollRunId: run.id,
          },
          tx,
        );
      }

      return { payment, emp: emp ?? undefined, run: updatedRun };
    });

    return this.toPaymentDto(result.payment, result.emp, result.run);
  }

  async listSalaryPayments(
    ctx: OrgContext,
    filter?: {
      readonly payrollRunId?: string;
      readonly employeeId?: string;
      readonly year?: number;
      readonly month?: number;
    },
  ): Promise<readonly SalaryPaymentDto[]> {
    const canReadAll = hasPermission(ctx, 'payroll:payments:manage') || hasPermission(ctx, 'payroll:read_all');
    if (!canReadAll && filter?.employeeId && filter.employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own salary payment history.');
    }
    const effectiveEmployeeId = canReadAll ? filter?.employeeId : (ctx.employeeId ?? '__none__');

    const [payments, employeesPage, runsPage] = await Promise.all([
      this.payrollRepo.listSalaryPayments(ctx, {
        payrollRunId: filter?.payrollRunId,
        employeeId: effectiveEmployeeId,
      }),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
    ]);

    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));
    const runMap = new Map(runsPage.items.map((r) => [r.id, r]));

    return payments
      .filter((p) => {
        const run = runMap.get(p.payrollRunId);
        if (filter?.year !== undefined && run && run.year !== filter.year) return false;
        if (filter?.month !== undefined && run && run.month !== filter.month) return false;
        return true;
      })
      .map((p) => this.toPaymentDto(p, empMap.get(p.employeeId), runMap.get(p.payrollRunId)));
  }

  async listSalaryPaymentsForRun(
    ctx: OrgContext,
    payrollRunId: string,
  ): Promise<readonly SalaryPaymentDto[]> {
    authorizeAnyPermission(ctx, ['payroll:payments:manage', 'payroll:read_all'], 'Only Owner or Admin may inspect run salary payments.');
    return this.listSalaryPayments(ctx, { payrollRunId });
  }

  async listPayslips(
    ctx: OrgContext,
    pagination: PaginationParams,
    requestedEmployeeId?: string,
  ): Promise<PaginatedResult<PayslipDto>> {
    const canReadAll = hasPermission(ctx, 'payroll:read_all');
    if (!canReadAll && requestedEmployeeId && requestedEmployeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own payslips.');
    }
    const targetEmpId = !canReadAll ? (ctx.employeeId ?? '__none__') : requestedEmployeeId;
    const filter = targetEmpId ? { employeeId: targetEmpId } : {};
    const [page, empMap, allPayments] = await Promise.all([
      this.payrollRepo.listPayslips(ctx, filter, pagination),
      targetEmpId
        ? this.employeeRepo
            .findById(ctx, targetEmpId)
            .then((e) => new Map(e ? [[e.id, e]] : []))
        : this.employeeRepo
            .list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 })
            .then((res) => new Map(res.items.map((e) => [e.id, e]))),
      this.payrollRepo.listSalaryPayments(ctx, {
        employeeId: targetEmpId,
      }),
    ]);

    const paidByEntry = new Map<string, bigint>();
    for (const p of allPayments) {
      if (p.status === 'PAID') {
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
      }
    }

    return {
      ...page,
      items: page.items.map((s) =>
        this.toPayslipDto(s, paidByEntry.get(s.payrollEntryId) ?? 0n, empMap.get(s.employeeId)),
      ),
    };
  }

  async getPayslipById(ctx: OrgContext, payslipId: string): Promise<PayslipDto> {
    const slip = await this.payrollRepo.findPayslipById(ctx, payslipId);
    if (!slip) {
      throw new AppError('NOT_FOUND', 'Payslip not found.');
    }
    if (!hasPermission(ctx, 'payroll:read_all') && slip.employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'You can only view your own payslips.');
    }

    const [emp, payments] = await Promise.all([
      this.employeeRepo.findById(ctx, slip.employeeId),
      this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: slip.payrollRunId }),
    ]);
    const paid = payments
      .filter((p) => p.payrollEntryId === slip.payrollEntryId && p.status === 'PAID')
      .reduce((s, p) => s + p.amountMinor, 0n);

    return this.toPayslipDto(slip, paid, emp ?? undefined);
  }

  async generatePayslipPdf(
    ctx: OrgContext,
    payslipId: string,
  ): Promise<{ readonly filename: string; readonly bytes: Uint8Array }> {
    const slip = await this.getPayslipById(ctx, payslipId);
    const bytes = generatePayslipPdfBytes({
      payslipNumber: slip.payslipNumber,
      year: slip.year,
      month: slip.month,
      currency: slip.currency,
      grossEarningsMinor: slip.grossEarningsMinor,
      totalDeductionsMinor: slip.totalDeductionsMinor,
      netPayMinor: slip.netPayMinor,
      issuedAt: slip.issuedAt,
      snapshot: slip.snapshot,
    });
    return {
      filename: `${slip.payslipNumber}.pdf`,
      bytes,
    };
  }

  async listAdvances(
    ctx: OrgContext,
    pagination: PaginationParams,
    requestedEmployeeId?: string,
  ): Promise<PaginatedResult<EmployeeAdvanceDto>> {
    const canManageAdvances = hasPermission(ctx, 'payroll:advances:manage') || hasPermission(ctx, 'payroll:read_all');
    if (!canManageAdvances && requestedEmployeeId && requestedEmployeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own salary advances.');
    }
    const filter = !canManageAdvances
      ? { employeeId: ctx.employeeId ?? '__none__' }
      : requestedEmployeeId
        ? { employeeId: requestedEmployeeId }
        : {};
    const [page, employeesPage] = await Promise.all([
      this.payrollRepo.listAdvances(ctx, filter, pagination),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
    ]);
    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));

    return {
      ...page,
      items: page.items.map((a) => this.toAdvanceDto(a, empMap.get(a.employeeId))),
    };
  }

  async createAdvance(
    ctx: OrgContext,
    input: CreateEmployeeAdvanceRequest,
  ): Promise<EmployeeAdvanceDto> {
    authorizePermission(
      ctx,
      'payroll:advances:manage',
      'Only Owner or Admin may issue salary advances.',
    );

    const [employee, settings, runsPage] = await Promise.all([
      this.employeeRepo.findById(ctx, input.employeeId),
      this.companyRepo.getOrganisationSettings(),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
    ]);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const finalizedPeriods = new Set(
      runsPage.items
        .filter((r) => r.status === 'FINALIZED' || r.status === 'PAID')
        .map((r) => formatYearMonth(r.year, r.month)),
    );

    const advanceDate = asLocalDate(input.advanceDate);
    const initialPeriod = parseYearMonthFromLocalDate(advanceDate);
    let applicable = { ...initialPeriod };
    for (
      let i = 0;
      i < 24 && finalizedPeriods.has(formatYearMonth(applicable.year, applicable.month));
      i++
    ) {
      applicable = advanceYearMonth(applicable.year, applicable.month);
    }

    const rolledToNextUnfinalized =
      applicable.year !== initialPeriod.year || applicable.month !== initialPeriod.month;
    const now = this.clock.now();
    const principal = BigInt(input.amountMinor);
    const referenceNumber = input.referenceNumber?.trim() ? input.referenceNumber.trim() : null;
    const remarks = input.remarks?.trim() ? input.remarks.trim() : null;

    const advance: EmployeeAdvance = {
      id: this.ids.nextId(),
      employeeId: employee.id,
      currency: (input.currency ?? settings?.currency ?? 'INR').toUpperCase(),
      principalAmountMinor: principal,
      remainingBalanceMinor: principal,
      advanceDate,
      applicableYear: applicable.year,
      applicableMonth: applicable.month,
      paymentMethod: input.paymentMethod,
      referenceNumber,
      remarks,
      status: rolledToNextUnfinalized ? 'OUTSTANDING' : 'ISSUED',
      issuedByUserId: ctx.actorUserId,
      deductedAt: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.payrollRepo.saveAdvance(ctx, advance, undefined, tx);
      await this.audit.record(
        ctx,
        {
          action: 'EMPLOYEE_ADVANCE_ISSUED',
          entityType: 'EmployeeAdvance',
          entityId: advance.id,
          afterJson: {
            employeeId: employee.id,
            amountMinor: input.amountMinor,
            advanceDate: advance.advanceDate,
            applicablePeriod: formatYearMonth(advance.applicableYear, advance.applicableMonth),
            paymentMethod: advance.paymentMethod,
            referenceNumber: advance.referenceNumber,
            status: advance.status,
          },
        },
        tx,
      );
    });

    return this.toAdvanceDto(advance, employee);
  }

  private toPolicyDto(p: PayrollPolicy): PayrollPolicyDto {
    const opts = extractPolicyConfig(p);
    return {
      id: p.id,
      name: p.name,
      payCycleAnchorDay: p.payCycleAnchorDay,
      paydayOffsetDays: p.paydayOffsetDays,
      prorationBasis: p.prorationBasis,
      roundingMode: p.roundingMode,
      countHolidaysAsPayable: p.countHolidaysAsPayable,
      countPaidLeaveAsPayable: p.countPaidLeaveAsPayable,
      countWeeklyOffsAsPayable: p.countWeeklyOffsAsPayable,
      autoDeductApprovedAdvances: p.autoDeductApprovedAdvances,
      unmarkedDaysAsPresent: opts.unmarkedDaysAsPresent,
      isDefault: p.isDefault,
      isActive: p.isActive,
      effectiveFrom: p.effectiveFrom,
      version: p.version,
    };
  }

  private toRunDto(
    r: PayrollRun,
    paidAmountMinor: bigint,
    policy?: PayrollPolicy | null,
  ): PayrollRunDto {
    const isFinalized = r.status === 'FINALIZED' || r.status === 'PAID';
    const remaining = r.totalNetMinor > paidAmountMinor ? r.totalNetMinor - paidAmountMinor : 0n;
    return {
      id: r.id,
      policyId: r.policyId,
      policyName: policy?.name,
      year: r.year,
      month: r.month,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      currency: r.currency,
      status: r.status,
      paymentStatus: derivePaymentSettlementStatus(r.totalNetMinor, paidAmountMinor, isFinalized),
      employeeCount: r.employeeCount,
      totalGrossMinor: Number(r.totalGrossMinor),
      totalDeductionsMinor: Number(r.totalDeductionsMinor),
      totalNetMinor: Number(r.totalNetMinor),
      paidAmountMinor: Number(paidAmountMinor),
      remainingAmountMinor: Number(remaining),
      finalizedAt: r.finalizedAt?.toISOString() ?? null,
      paidAt: r.paidAt?.toISOString() ?? null,
      voidReason: r.voidReason,
      version: r.version,
      createdAt: r.createdAt.toISOString(),
    };
  }

  private toEntryDto(
    e: PayrollEntry,
    paidAmountMinor: bigint,
    isFinalized: boolean,
    employee?: Employee,
  ): PayrollEntryDto {
    const remaining = e.netPayMinor > paidAmountMinor ? e.netPayMinor - paidAmountMinor : 0n;
    return {
      id: e.id,
      payrollRunId: e.payrollRunId,
      employeeId: e.employeeId,
      employeeCode: employee?.employeeCode,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      salaryPackageId: e.salaryPackageId,
      monthlySalaryMinor: Number(e.monthlySalaryMinor),
      dailySalaryMinor: Number(e.dailySalaryMinor),
      periodDaysHalf: e.periodDaysHalf,
      presentDays: e.presentDays,
      halfDays: e.halfDays,
      absentDays: e.absentDays,
      paidLeaveDays: e.paidLeaveDaysHalf / 2,
      unpaidLeaveDays: e.unpaidLeaveDaysHalf / 2,
      holidayDays: e.holidayDays,
      payableDaysHalf: e.payableDaysHalf,
      lopDaysHalf: e.lopDaysHalf,
      attendanceSalaryMinor: Number(e.attendanceSalaryMinor),
      bonusMinor: Number(e.bonusMinor),
      grossEarningsMinor: Number(e.grossEarningsMinor),
      totalDeductionsMinor: Number(e.totalDeductionsMinor),
      employerContribMinor: Number(e.employerContribMinor),
      advanceDeductedMinor: Number(e.advanceDeductedMinor),
      otherDeductionsMinor: Number(e.otherDeductionsMinor),
      netPayMinor: Number(e.netPayMinor),
      paidAmountMinor: Number(paidAmountMinor),
      remainingAmountMinor: Number(remaining),
      paymentStatus: derivePaymentSettlementStatus(e.netPayMinor, paidAmountMinor, isFinalized),
      warnings: e.warningsJson ?? [],
      lineItems: e.lineItems.map((li) => ({
        id: li.id,
        componentId: li.componentId,
        code: li.code,
        name: li.name,
        category: li.category,
        amountMinor: Number(li.amountMinor),
        isAdjustment: li.isAdjustment,
        notes: li.notes,
      })),
    };
  }

  private toPayslipDto(
    s: Payslip,
    paidAmountMinor: bigint,
    employee?: Employee,
  ): PayslipDto {
    const remaining = s.netPayMinor > paidAmountMinor ? s.netPayMinor - paidAmountMinor : 0n;
    return {
      id: s.id,
      payrollRunId: s.payrollRunId,
      payrollEntryId: s.payrollEntryId,
      employeeId: s.employeeId,
      employeeCode: employee?.employeeCode ?? (s.snapshotJson.employeeCode as string | undefined),
      employeeName:
        employee
          ? `${employee.firstName} ${employee.lastName}`.trim()
          : (s.snapshotJson.employeeName as string | undefined),
      year: s.year,
      month: s.month,
      payslipNumber: s.payslipNumber,
      currency: s.currency,
      grossEarningsMinor: Number(s.grossEarningsMinor),
      totalDeductionsMinor: Number(s.totalDeductionsMinor),
      netPayMinor: Number(s.netPayMinor),
      paidAmountMinor: Number(paidAmountMinor),
      remainingAmountMinor: Number(remaining),
      paymentStatus: derivePaymentSettlementStatus(s.netPayMinor, paidAmountMinor, true),
      issuedAt: s.issuedAt.toISOString(),
      snapshot: s.snapshotJson,
    };
  }

  private toPaymentDto(p: SalaryPayment, employee?: Employee, run?: PayrollRun): SalaryPaymentDto {
    const fallbackYear = Number(p.paymentDate.slice(0, 4));
    const fallbackMonth = Number(p.paymentDate.slice(5, 7));
    const year = run?.year ?? fallbackYear;
    const month = run?.month ?? fallbackMonth;
    return {
      id: p.id,
      payrollRunId: p.payrollRunId,
      payrollEntryId: p.payrollEntryId,
      employeeId: p.employeeId,
      employeeCode: employee?.employeeCode,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      year,
      month,
      period: formatYearMonth(year, month),
      currency: p.currency,
      amountMinor: Number(p.amountMinor),
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod,
      status: p.status,
      referenceNumber: p.referenceNumber,
      remarks: p.remarks,
      paidAt: p.paidAt?.toISOString() ?? null,
      version: p.version,
    };
  }

  private toAdvanceDto(a: EmployeeAdvance, employee?: Employee): EmployeeAdvanceDto {
    const recoveredMinor = a.principalAmountMinor - a.remainingBalanceMinor;
    return {
      id: a.id,
      employeeId: a.employeeId,
      employeeCode: employee?.employeeCode,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      currency: a.currency,
      principalAmountMinor: Number(a.principalAmountMinor),
      remainingBalanceMinor: Number(a.remainingBalanceMinor),
      recoveredAmountMinor: Number(recoveredMinor > 0n ? recoveredMinor : 0n),
      advanceDate: a.advanceDate,
      applicableYear: a.applicableYear,
      applicableMonth: a.applicableMonth,
      applicablePeriod: formatYearMonth(a.applicableYear, a.applicableMonth),
      paymentMethod: a.paymentMethod,
      referenceNumber: a.referenceNumber,
      remarks: a.remarks,
      status: a.status,
      deductedAt: a.deductedAt?.toISOString() ?? null,
      version: a.version,
      createdAt: a.createdAt.toISOString(),
    };
  }
}

export const PayrollQueryService = PayrollService;
