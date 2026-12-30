import type {
  AdjustPayrollEntryRequest,
  CreateEmployeeAdvanceRequest,
  CreatePayrollPolicyRequest,
  CreatePayrollRunRequest,
  CreateSalaryComponentRequest,
  EmployeeAdvanceDto,
  EmployeeSalaryLedgerDto,
  FinalizePayrollEntryRequest,
  PayrollEntryDto,
  PayrollPolicyDto,
  PayrollRunDetailDto,
  PayrollRunDto,
  PayrollTransitionRequest,
  PayslipDto,
  ProcessEmployeePendingMonthsRequest,
  ProcessPendingMonthsResultDto,
  RecordAllocatedSalaryPaymentRequest,
  RecordSalaryPaymentRequest,
  SalaryComponentDto,
  SalaryLedgerMonthRowDto,
  SalaryLedgerOverviewDto,
  SalaryPaymentAllocationItemDto,
  SalaryPaymentBatchDto,
  SalaryPaymentDto,
  UnprocessedMonthReadiness,
  UnprocessedPendingMonthDto,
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
  type TransactionScope,
  type UnitOfWork,
} from '@shared/persistence';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import { toLocalDateInTimezone } from '@modules/attendance/domain/attendance-evaluator';
import type { AttendanceRepository } from '@modules/attendance/repository/attendance.repository';
import type {
  Department,
  Designation,
  Holiday,
  OrganisationSettings,
} from '@modules/company/domain/company';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { Employee } from '@modules/employee/domain/employee';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type { LeaveRequest, LeaveType } from '@modules/leave/domain/leave';
import type { LeaveRepository } from '@modules/leave/repository/leave.repository';
import type { NotificationDispatcherPort } from '@modules/notification/application/ports';
import {
  advanceYearMonth,
  allocatePaymentOldestFirst,
  canTransitionPayrollRun,
  compareYearMonth,
  derivePaymentSettlementStatus,
  formatYearMonth,
  isPayrollEntryFinalized,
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

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function formatMonthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1] ?? String(month)} ${year}`;
}

function clampPeriodStart(
  joiningYm: { year: number; month: number },
  currentYm: { year: number; month: number },
  maxLookbackMonths = 36,
): { year: number; month: number } {
  const currentTotal = currentYm.year * 12 + (currentYm.month - 1);
  const floorTotal = currentTotal - (maxLookbackMonths - 1);
  const joinTotal = joiningYm.year * 12 + (joiningYm.month - 1);
  const targetTotal = Math.max(joinTotal, floorTotal);
  return {
    year: Math.floor(targetTotal / 12),
    month: (targetTotal % 12) + 1,
  };
}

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

    const entryDtos: PayrollEntryDto[] = [...entries]
      .sort((a, b) => {
        const ea = empMap.get(a.employeeId)?.employeeCode ?? '';
        const eb = empMap.get(b.employeeId)?.employeeCode ?? '';
        return ea.localeCompare(eb);
      })
      .map((e) =>
        this.toEntryDto(
          e,
          paidByEntry.get(e.id) ?? 0n,
          isPayrollEntryFinalized(e, run),
          empMap.get(e.employeeId),
        ),
      );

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

    const keptFinalizedEntries = existingEntries.filter((e) => isPayrollEntryFinalized(e, run));
    const keptFinalizedEmployeeIds = new Set(keptFinalizedEntries.map((e) => e.employeeId));

    // Filter employees eligible during this payroll period (preserving already-finalized entries untouched)
    const eligibleEmployees = allEmployeesPage.items.filter((emp) => {
      if (keptFinalizedEmployeeIds.has(emp.id)) return false;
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
    const newEntries: PayrollEntry[] = [...keptFinalizedEntries];
    let totalGrossMinor = keptFinalizedEntries.reduce((s, e) => s + e.grossEarningsMinor, 0n);
    let totalDeductionsMinor = keptFinalizedEntries.reduce((s, e) => s + e.totalDeductionsMinor, 0n);
    let totalNetMinor = keptFinalizedEntries.reduce((s, e) => s + e.netPayMinor, 0n);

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

      const warnings = [...calc.warnings];
      if (empAttRecords.length === 0) {
        warnings.push(
          `No attendance records logged for ${formatYearMonth(run.year, run.month)}; calculated using policy defaults.`,
        );
      }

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
        warningsJson: warnings.length > 0 ? warnings : null,
        status: 'CALCULATED',
        finalizedAt: null,
        finalizedByUserId: null,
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
      isPayrollEntryFinalized(entry, run) ||
      run.status === 'APPROVED' ||
      run.status === 'VOIDED'
    ) {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        `Cannot modify entries while payroll entry/run is ${entry.status ?? run.status}.`,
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

      const unfinalizedEntries = entries.filter((e) => !isPayrollEntryFinalized(e, run));
      const hasNegativeNet = unfinalizedEntries.some((e) => e.netPayMinor < 0n);
      if (hasNegativeNet && !input.acknowledgeWarnings) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'One or more employees have negative net payable; acknowledge warnings to finalize.',
        );
      }

      const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));

      const [allPeriodAttendancePage, approvedLeavesPage, runPayments] = await Promise.all([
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
        this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: run.id }),
      ]);

      let payslipCount = 0;

      await this.uow.runInOrgTransaction(ctx, async (tx) => {
        if (unfinalizedEntries.length > 0) {
          const slips = await this.finalizeEntriesWithinTx(ctx, tx, {
            run,
            entriesToFinalize: unfinalizedEntries,
            settings,
            policy,
            departments: structure.departments,
            designations: structure.designations,
            empMap,
            holidays,
            leaveTypes,
            runs: runsPage.items,
            allAdvances: allAdvancesPage.items,
            periodAttendanceRecords: allPeriodAttendancePage.items,
            approvedLeaveRequests: approvedLeavesPage.items,
            now,
          });
          payslipCount = slips.length;
        }

        const paidByEntry = new Map<string, bigint>();
        for (const p of runPayments) {
          if (p.status === 'PAID') {
            paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
          }
        }
        const allEntriesSettled =
          entries.length > 0 &&
          entries.every((e) => (paidByEntry.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n));

        const finalizedRun: PayrollRun = {
          ...run,
          status: allEntriesSettled && runPayments.some((p) => p.status === 'PAID') ? 'PAID' : 'FINALIZED',
          finalizedAt: run.finalizedAt ?? now,
          finalizedByUserId: run.finalizedByUserId ?? ctx.actorUserId,
          paidAt: allEntriesSettled && runPayments.some((p) => p.status === 'PAID') ? now : run.paidAt,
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
              status: finalizedRun.status,
              payslipCount,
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
      if (run.status === 'VOIDED' || !isPayrollEntryFinalized(entry, run)) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'Salary payments can only be recorded after payroll finalization.',
        );
      }

      const [existingRunPayments, runEntries, emp] = await Promise.all([
        this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: run.id }, tx),
        this.payrollRepo.listEntriesForRun(ctx, run.id, tx),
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
        allocationMode: 'SINGLE',
        paymentBatchId: null,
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
      const paidByEntryAfter = new Map<string, bigint>();
      for (const p of existingRunPayments) {
        if (p.status === 'PAID') {
          paidByEntryAfter.set(
            p.payrollEntryId,
            (paidByEntryAfter.get(p.payrollEntryId) ?? 0n) + p.amountMinor,
          );
        }
      }
      paidByEntryAfter.set(entry.id, paidAfterEntry);

      const totalRunPaidAfter =
        existingRunPayments
          .filter((p) => p.status === 'PAID')
          .reduce((s, p) => s + p.amountMinor, 0n) + payAmount;
      const entrySettlementStatus = derivePaymentSettlementStatus(
        entry.netPayMinor,
        paidAfterEntry,
        true,
      );
      const allRunEntriesFinalized =
        runEntries.length > 0 && runEntries.every((e) => isPayrollEntryFinalized(e, run));
      const allRunEntriesSettled =
        allRunEntriesFinalized &&
        runEntries.every(
          (e) => (paidByEntryAfter.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n),
        );
      const runSettlementStatus = derivePaymentSettlementStatus(
        run.totalNetMinor,
        totalRunPaidAfter,
        allRunEntriesFinalized,
      );

      await this.payrollRepo.saveSalaryPayment(ctx, payment, undefined, tx);

      if (remainingAfterEntry <= 0n && entry.status !== 'PAID') {
        await this.payrollRepo.saveEntry(
          ctx,
          { ...entry, status: 'PAID', finalizedAt: entry.finalizedAt ?? run.finalizedAt ?? now, updatedAt: now },
          tx,
        );
      }

      let updatedRun = run;
      if (allRunEntriesSettled && run.status === 'FINALIZED') {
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

    const [employee, settings, runsPage, empEntries] = await Promise.all([
      this.employeeRepo.findById(ctx, input.employeeId),
      this.companyRepo.getOrganisationSettings(),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
      this.payrollRepo.listEntriesForEmployee(ctx, input.employeeId),
    ]);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const runsById = new Map(runsPage.items.map((r) => [r.id, r]));
    const finalizedPeriods = new Set<string>();
    for (const entry of empEntries) {
      const parentRun = runsById.get(entry.payrollRunId);
      if (!parentRun || parentRun.status === 'VOIDED') continue;
      if (isPayrollEntryFinalized(entry, parentRun)) {
        finalizedPeriods.add(formatYearMonth(parentRun.year, parentRun.month));
      }
    }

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

  /**
   * Resolve historical salary package effective within [periodStart, periodEnd] without
   * inventing a future salary revision for past months.
   */
  private resolveEffectivePackageForPeriod<
    T extends {
      readonly effectiveFrom: string;
      readonly effectiveTo: string | null;
      readonly createdAt: Date;
    },
  >(packages: readonly T[], periodStart: string, periodEnd: string): T | null {
    const activeAtMonthEnd = packages
      .filter((p) => p.effectiveFrom <= periodEnd && (!p.effectiveTo || p.effectiveTo >= periodEnd))
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
    if (activeAtMonthEnd.length > 0) {
      return activeAtMonthEnd[0]!;
    }

    const overlappingInPeriod = packages
      .filter((p) => p.effectiveFrom <= periodEnd && (!p.effectiveTo || p.effectiveTo >= periodStart))
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
    return overlappingInPeriod[0] ?? null;
  }

  private async finalizeEntriesWithinTx(
    ctx: OrgContext,
    tx: TransactionScope,
    params: {
      readonly run: PayrollRun;
      readonly entriesToFinalize: readonly PayrollEntry[];
      readonly settings: OrganisationSettings;
      readonly policy: PayrollPolicy;
      readonly departments: readonly Department[];
      readonly designations: readonly Designation[];
      readonly empMap: ReadonlyMap<string, Employee>;
      readonly holidays: readonly Holiday[];
      readonly leaveTypes: readonly LeaveType[];
      readonly runs: readonly PayrollRun[];
      readonly allAdvances: readonly EmployeeAdvance[];
      readonly periodAttendanceRecords: readonly AttendanceRecord[];
      readonly approvedLeaveRequests: readonly LeaveRequest[];
      readonly now: Date;
    },
  ): Promise<readonly Payslip[]> {
    const {
      run,
      entriesToFinalize,
      settings,
      policy,
      departments,
      designations,
      empMap,
      holidays,
      leaveTypes,
      runs,
      allAdvances,
      periodAttendanceRecords,
      approvedLeaveRequests,
      now,
    } = params;

    if (entriesToFinalize.length === 0) return [];

    const existingReps = await this.payrollRepo.listAdvanceRepaymentsForEntries(
      ctx,
      entriesToFinalize.map((e) => e.id),
      tx,
    );
    if (existingReps.length > 0) {
      const dupEntryId = existingReps[0]!.payrollEntryId ?? run.id;
      throw new AppError(
        'CONFLICT',
        `Duplicate advance deduction already exists for payroll entry ${dupEntryId}.`,
      );
    }

    const referencedAdvanceIds = Array.from(
      new Set(
        entriesToFinalize.flatMap((entry) =>
          entry.lineItems
            .filter((li) => li.code === 'ADV_REC' && li.category === 'DEDUCTION' && li.amountMinor > 0n)
            .map((li) => (li.notes?.startsWith('ADV:') ? li.notes.slice(4) : null))
            .filter((id): id is string => Boolean(id)),
        ),
      ),
    );

    const finalizedPeriodKeys = new Set<string>(
      runs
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

    const mm = String(run.month).padStart(2, '0');
    const advanceDetailsById = new Map<
      string,
      { advanceDate: string; paymentMethod: string; referenceNumber: string | null }
    >();

    const loadedAdvances = await this.payrollRepo.listAdvancesByIds(ctx, referencedAdvanceIds, tx);
    const advanceById = new Map(loadedAdvances.map((adv) => [adv.id, adv]));
    const touchedAdvanceIds = new Set<string>();
    const finalizedEmployeeIds = new Set(entriesToFinalize.map((e) => e.employeeId));

    for (const entry of entriesToFinalize) {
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
        await this.payrollRepo.saveAdvance(ctx, nextAdvance, adv.version, tx);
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

    // Carry forward open advances for ONLY employees finalized in this batch whose recovery was 0
    for (const adv of allAdvances) {
      if (
        !finalizedEmployeeIds.has(adv.employeeId) ||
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

    // Build payslip snapshots & persist entry finalization timestamps
    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
    const desigMap = new Map(designations.map((d) => [d.id, d.title]));
    const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
    const weeklyOffDays = settings.weeklyOffDays ?? [0];
    const leaveTypesById = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const periodDates = enumeratePeriodDates(run.periodStart, run.periodEnd);
    const prefix = settings.payslipPrefix ?? 'PS';

    const attendanceByEmp = new Map<string, AttendanceRecord[]>();
    for (const rec of periodAttendanceRecords) {
      if (!finalizedEmployeeIds.has(rec.employeeId)) continue;
      const list = attendanceByEmp.get(rec.employeeId);
      if (list) list.push(rec);
      else attendanceByEmp.set(rec.employeeId, [rec]);
    }

    const paidLeaveIdsByEmp = new Map<string, Set<string>>();
    const halfDayLeaveIdsByEmp = new Map<string, Set<string>>();
    for (const lr of approvedLeaveRequests) {
      if (!finalizedEmployeeIds.has(lr.employeeId)) continue;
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

    const payslips: Payslip[] = [];
    for (const entry of entriesToFinalize) {
      const finalizedEntry: PayrollEntry = {
        ...entry,
        status: 'FINALIZED',
        finalizedAt: entry.finalizedAt ?? now,
        finalizedByUserId: entry.finalizedByUserId ?? ctx.actorUserId,
        updatedAt: now,
      };
      await this.payrollRepo.saveEntry(ctx, finalizedEntry, tx);

      const emp = empMap.get(entry.employeeId);
      if (!emp) continue;

      const attSummary = summarizeAttendanceForPayroll({
        periodDates,
        joiningDate: emp.joiningDate,
        terminationDate: emp.terminationDate,
        records: attendanceByEmp.get(emp.id) ?? [],
        paidLeaveRequestIds: paidLeaveIdsByEmp.get(emp.id) ?? new Set<string>(),
        leaveHalfDayRequestIds: halfDayLeaveIdsByEmp.get(emp.id) ?? new Set<string>(),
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

    if (payslips.length > 0) {
      await this.payrollRepo.savePayslips(ctx, payslips, tx);
      if (this.notifications) {
        for (const slip of payslips) {
          await this.notifications.notifyPayslipPublished(
            ctx,
            {
              employeeId: slip.employeeId,
              payslipNumber: slip.payslipNumber,
              periodLabel: `${slip.year}-${mm}`,
              netPayFormatted: formatMoneyFromMinor(slip.netPayMinor, slip.currency),
              payrollRunId: run.id,
            },
            tx,
          );
        }
      }
    }

    return payslips;
  }

  /**
   * Process one or multiple pending months for a single employee without combining months
   * or silently overwriting already finalized payroll entries.
   */
  async processPendingMonthsForEmployee(
    ctx: OrgContext,
    input: ProcessEmployeePendingMonthsRequest,
  ): Promise<ProcessPendingMonthsResultDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may process pending payroll months.');

    const [
      employee,
      settings,
      policy,
      structure,
      components,
      leaveTypes,
      empPackages,
    ] = await Promise.all([
      this.employeeRepo.findById(ctx, input.employeeId),
      this.companyRepo.getOrganisationSettings(),
      input.policyId
        ? this.payrollRepo.findPolicyById(ctx, input.policyId)
        : this.payrollRepo.findDefaultPolicy(ctx),
      this.companyRepo.listBranches(ctx).then(async (branches) => ({
        branches,
        departments: await this.companyRepo.listDepartments(ctx),
        designations: await this.companyRepo.listDesignations(ctx),
      })),
      this.payrollRepo.listSalaryComponents(ctx),
      this.leaveRepo.listLeaveTypes(ctx),
      this.employeeRepo.listSalaryPackages(ctx, input.employeeId),
    ]);

    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    if (!settings || !policy) {
      throw new AppError('VALIDATION_ERROR', 'Organisation settings or payroll policy missing.');
    }

    // Deduplicate & process strictly in chronological ascending order so advance recovery sequences cleanly
    const dedupMap = new Map<string, { year: number; month: number }>();
    for (const p of input.periods) {
      dedupMap.set(formatYearMonth(p.year, p.month), { year: p.year, month: p.month });
    }
    const sortedPeriods = Array.from(dedupMap.values()).sort((a, b) =>
      compareYearMonth(a.year, a.month, b.year, b.month),
    );

    const componentsById = new Map(components.map((c) => [c.id, c]));
    const leaveTypesById = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const weeklyOffDays = settings.weeklyOffDays ?? [0];
    const currency = (settings.currency ?? 'INR').toUpperCase();
    const empMap = new Map([[employee.id, employee]]);

    const approvedLeavesPage = await this.leaveRepo.listRequests(
      ctx,
      { employeeId: employee.id, status: 'APPROVED' },
      { page: 1, pageSize: 2000 },
    );
    const paidLeaveIds = new Set<string>();
    const halfDayLeaveIds = new Set<string>();
    for (const lr of approvedLeavesPage.items) {
      if (leaveTypesById.get(lr.leaveTypeId)?.isPaid) paidLeaveIds.add(lr.id);
      if (lr.halfDayPortion !== 'NONE') halfDayLeaveIds.add(lr.id);
    }

    const processedMonths: ProcessPendingMonthsResultDto['processedMonths'] = [];
    const skippedMonths: ProcessPendingMonthsResultDto['skippedMonths'] = [];

    for (const { year, month } of sortedPeriods) {
      const periodKey = formatYearMonth(year, month);
      const { periodStart, periodEnd } = buildPeriodBounds(year, month);

      if (employee.joiningDate > periodEnd) {
        skippedMonths.push({
          period: periodKey,
          reason: `Employee joined on ${employee.joiningDate}, after ${periodKey}.`,
        });
        continue;
      }
      if (employee.terminationDate && employee.terminationDate < periodStart) {
        skippedMonths.push({
          period: periodKey,
          reason: `Employee exited on ${employee.terminationDate}, before ${periodKey}.`,
        });
        continue;
      }
      if (employee.status === 'INVITED' || employee.status === 'SUSPENDED') {
        skippedMonths.push({
          period: periodKey,
          reason: `Employee status is ${employee.status}; activate employee before processing payroll.`,
        });
        continue;
      }

      const [existingRun, holidays, empAttPage, runsPage, advancesPage] = await Promise.all([
        this.payrollRepo.findActiveRunByPeriod(ctx, year, month),
        this.companyRepo.listHolidaysInRange(ctx, periodStart, periodEnd),
        this.attendanceRepo.listRecords(
          ctx,
          { employeeId: employee.id, fromDate: periodStart, toDate: periodEnd },
          { page: 1, pageSize: 200 },
        ),
        this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
        this.payrollRepo.listAdvances(ctx, { employeeId: employee.id }, { page: 1, pageSize: 500 }),
      ]);

      const existingEntries = existingRun
        ? await this.payrollRepo.listEntriesForRun(ctx, existingRun.id)
        : [];
      const existingEmpEntry = existingEntries.find((e) => e.employeeId === employee.id) ?? null;

      if (existingEmpEntry && existingRun && isPayrollEntryFinalized(existingEmpEntry, existingRun)) {
        skippedMonths.push({
          period: periodKey,
          reason: `Payroll for ${periodKey} is already finalized for this employee.`,
        });
        continue;
      }

      const pkg = this.resolveEffectivePackageForPeriod(empPackages, periodStart, periodEnd);
      if (!pkg && input.autoFinalize && !input.acknowledgeWarnings) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          `Historical salary package is missing for ${employee.employeeCode} in ${periodKey}. Add an effective salary package or process as Draft with warnings acknowledged.`,
        );
      }

      const periodDates = enumeratePeriodDates(periodStart, periodEnd);
      const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
      const attendanceSummary = summarizeAttendanceForPayroll({
        periodDates,
        joiningDate: employee.joiningDate,
        terminationDate: employee.terminationDate,
        records: empAttPage.items,
        paidLeaveRequestIds: paidLeaveIds,
        leaveHalfDayRequestIds: halfDayLeaveIds,
        weeklyOffDays,
        holidayDates,
        policy,
      });

      const manualAdjustments: ManualAdjustmentInput[] | undefined = existingEmpEntry
        ? existingEmpEntry.lineItems
            .filter(
              (li) =>
                li.isAdjustment &&
                li.code !== 'ADV_REC' &&
                (li.category === 'EARNING' || li.category === 'DEDUCTION'),
            )
            .map((li) => ({
              code: li.code,
              name: li.name,
              category: li.category as 'EARNING' | 'DEDUCTION',
              amountMinor: li.amountMinor,
              notes: li.notes,
            }))
        : undefined;

      // Guard against duplicate advance recovery across any other entries/runs
      const otherEntryIds = existingEmpEntry ? [existingEmpEntry.id] : [];
      const alreadyDeductedAdvanceIds = new Set<string>();
      if (otherEntryIds.length > 0) {
        const reps = await this.payrollRepo.listAdvanceRepaymentsForEntries(ctx, otherEntryIds);
        reps.forEach((r) => alreadyDeductedAdvanceIds.add(r.advanceId));
      }

      const empAdvances = advancesPage.items.filter(
        (a) =>
          a.status !== 'DEDUCTED' &&
          a.remainingBalanceMinor > 0n &&
          compareYearMonth(a.applicableYear, a.applicableMonth, year, month) <= 0,
      );

      const entryId = existingEmpEntry?.id ?? this.ids.nextId();
      const calc = calculateEmployeePayrollEntry({
        payrollEntryId: entryId,
        runYear: year,
        runMonth: month,
        employee,
        salaryPackage: pkg,
        componentsById,
        policy,
        attendance: attendanceSummary,
        eligibleAdvances: empAdvances,
        alreadyDeductedAdvanceIds,
        manualAdjustments,
        generateId: () => this.ids.nextId(),
      });

      const warnings = [...calc.warnings];
      if (empAttPage.items.length === 0) {
        warnings.push(
          `No attendance records found for ${periodKey}; calculated using organisation policy defaults.`,
        );
      }

      if (input.autoFinalize && calc.netPayMinor < 0n && !input.acknowledgeWarnings) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          `Net payable for ${periodKey} is negative; acknowledge warnings or finalize as draft.`,
        );
      }

      const now = this.clock.now();
      const draftEntry: PayrollEntry = {
        id: entryId,
        payrollRunId: existingRun?.id ?? this.ids.nextId(),
        employeeId: employee.id,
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
        warningsJson: warnings.length > 0 ? warnings : null,
        status: input.autoFinalize ? 'FINALIZED' : 'CALCULATED',
        finalizedAt: input.autoFinalize ? now : null,
        finalizedByUserId: input.autoFinalize ? ctx.actorUserId : null,
        lineItems: calc.lineItems,
        createdAt: existingEmpEntry?.createdAt ?? now,
        updatedAt: now,
      };

      const committed = await this.uow.runInOrgTransaction(ctx, async (tx) => {
        let targetRun: PayrollRun;
        if (!existingRun) {
          targetRun = {
            id: draftEntry.payrollRunId,
            policyId: policy.id,
            year,
            month,
            periodStart,
            periodEnd,
            currency,
            status: 'CALCULATED',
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
          await this.payrollRepo.saveRun(ctx, targetRun, undefined, tx);
        } else {
          const freshRun = await this.payrollRepo.findRunById(ctx, existingRun.id, tx);
          targetRun = freshRun ?? existingRun;
        }

        const entryForRun: PayrollEntry = {
          ...draftEntry,
          payrollRunId: targetRun.id,
        };
        await this.payrollRepo.saveEntry(ctx, entryForRun, tx);

        if (input.autoFinalize) {
          await this.finalizeEntriesWithinTx(ctx, tx, {
            run: targetRun,
            entriesToFinalize: [entryForRun],
            settings,
            policy,
            departments: structure.departments,
            designations: structure.designations,
            empMap,
            holidays,
            leaveTypes,
            runs: runsPage.items,
            allAdvances: advancesPage.items,
            periodAttendanceRecords: empAttPage.items,
            approvedLeaveRequests: approvedLeavesPage.items,
            now,
          });
        }

        const [latestEntries, latestPayments] = await Promise.all([
          this.payrollRepo.listEntriesForRun(ctx, targetRun.id, tx),
          this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: targetRun.id }, tx),
        ]);

        const paidByEntry = new Map<string, bigint>();
        for (const p of latestPayments) {
          if (p.status === 'PAID') {
            paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
          }
        }
        const totalGross = latestEntries.reduce((s, e) => s + e.grossEarningsMinor, 0n);
        const totalDed = latestEntries.reduce((s, e) => s + e.totalDeductionsMinor, 0n);
        const totalNet = latestEntries.reduce((s, e) => s + e.netPayMinor, 0n);
        const allFinalized =
          latestEntries.length > 0 && latestEntries.every((e) => isPayrollEntryFinalized(e, targetRun));
        const allPaid =
          allFinalized &&
          latestEntries.every(
            (e) => (paidByEntry.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n),
          ) &&
          latestPayments.some((p) => p.status === 'PAID');

        const nextStatus: PayrollRunStatus = allFinalized
          ? allPaid
            ? 'PAID'
            : 'FINALIZED'
          : 'CALCULATED';

        const updatedRun: PayrollRun = {
          ...targetRun,
          status: nextStatus,
          employeeCount: latestEntries.length,
          totalGrossMinor: totalGross,
          totalDeductionsMinor: totalDed,
          totalNetMinor: totalNet,
          finalizedAt: allFinalized ? (targetRun.finalizedAt ?? now) : targetRun.finalizedAt,
          finalizedByUserId: allFinalized
            ? (targetRun.finalizedByUserId ?? ctx.actorUserId)
            : targetRun.finalizedByUserId,
          paidAt: allPaid ? (targetRun.paidAt ?? now) : null,
          version: targetRun.version + 1,
          updatedAt: now,
        };
        await this.payrollRepo.saveRun(ctx, updatedRun, targetRun.version, tx);

        await this.audit.record(
          ctx,
          {
            action: input.autoFinalize
              ? 'EMPLOYEE_PENDING_MONTH_FINALIZED'
              : 'EMPLOYEE_PENDING_MONTH_CALCULATED',
            entityType: 'PayrollEntry',
            entityId: entryForRun.id,
            afterJson: {
              employeeId: employee.id,
              employeeCode: employee.employeeCode,
              period: periodKey,
              payrollRunId: updatedRun.id,
              entryStatus: entryForRun.status,
              netPayMinor: Number(entryForRun.netPayMinor),
              advanceDeductedMinor: Number(entryForRun.advanceDeductedMinor),
              warnings,
            },
          },
          tx,
        );

        return {
          payrollRunId: updatedRun.id,
          payrollEntryId: entryForRun.id,
          entryStatus: (entryForRun.status ?? 'CALCULATED') as PayrollRunStatus,
          isFinalized: Boolean(input.autoFinalize),
          netPayMinor: Number(entryForRun.netPayMinor),
        };
      });

      processedMonths.push({
        period: periodKey,
        payrollRunId: committed.payrollRunId,
        payrollEntryId: committed.payrollEntryId,
        entryStatus: committed.entryStatus,
        isFinalized: committed.isFinalized,
        netPayMinor: committed.netPayMinor,
        warnings,
      });
    }

    return {
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      processedMonths,
      skippedMonths,
    };
  }

  /**
   * Finalize an individual employee's unfinalized payroll entry directly from the ledger.
   */
  async finalizePayrollEntry(
    ctx: OrgContext,
    entryId: string,
    input: FinalizePayrollEntryRequest = { acknowledgeWarnings: false },
  ): Promise<PayrollRunDetailDto> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may finalize payroll entries.');

    const entry = await this.payrollRepo.findEntryById(ctx, entryId);
    if (!entry) {
      throw new AppError('NOT_FOUND', 'Payroll entry not found.');
    }
    const run = await this.payrollRepo.findRunById(ctx, entry.payrollRunId);
    if (!run || run.status === 'VOIDED') {
      throw new AppError('NOT_FOUND', 'Active parent payroll run not found.');
    }
    if (isPayrollEntryFinalized(entry, run)) {
      throw new AppError('CONFLICT', 'Payroll entry is already finalized and immutable.');
    }
    if (entry.netPayMinor < 0n && !input.acknowledgeWarnings) {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        'Net payable is negative; acknowledge warnings to finalize.',
      );
    }

    const [
      settings,
      policy,
      structure,
      emp,
      holidays,
      leaveTypes,
      runsPage,
      allAdvancesPage,
      periodAttendancePage,
      approvedLeavesPage,
    ] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      this.payrollRepo.findPolicyById(ctx, run.policyId),
      this.companyRepo.listBranches(ctx).then(async (branches) => ({
        branches,
        departments: await this.companyRepo.listDepartments(ctx),
        designations: await this.companyRepo.listDesignations(ctx),
      })),
      this.employeeRepo.findById(ctx, entry.employeeId),
      this.companyRepo.listHolidaysInRange(ctx, run.periodStart, run.periodEnd),
      this.leaveRepo.listLeaveTypes(ctx),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
      this.payrollRepo.listAdvances(ctx, { employeeId: entry.employeeId }, { page: 1, pageSize: 500 }),
      this.attendanceRepo.listRecords(
        ctx,
        { employeeId: entry.employeeId, fromDate: run.periodStart, toDate: run.periodEnd },
        { page: 1, pageSize: 200 },
      ),
      this.leaveRepo.listRequests(
        ctx,
        { employeeId: entry.employeeId, status: 'APPROVED' },
        { page: 1, pageSize: 1000 },
      ),
    ]);

    if (!settings || !policy || !emp) {
      throw new AppError('NOT_FOUND', 'Required organisation settings, policy, or employee missing.');
    }

    const now = this.clock.now();
    const empMap = new Map([[emp.id, emp]]);

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.finalizeEntriesWithinTx(ctx, tx, {
        run,
        entriesToFinalize: [entry],
        settings,
        policy,
        departments: structure.departments,
        designations: structure.designations,
        empMap,
        holidays,
        leaveTypes,
        runs: runsPage.items,
        allAdvances: allAdvancesPage.items,
        periodAttendanceRecords: periodAttendancePage.items,
        approvedLeaveRequests: approvedLeavesPage.items,
        now,
      });

      const [latestEntries, latestPayments] = await Promise.all([
        this.payrollRepo.listEntriesForRun(ctx, run.id, tx),
        this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: run.id }, tx),
      ]);
      const paidByEntry = new Map<string, bigint>();
      for (const p of latestPayments) {
        if (p.status === 'PAID') {
          paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        }
      }
      const allFinalized = latestEntries.every((e) => isPayrollEntryFinalized(e, run));
      const allPaid =
        allFinalized &&
        latestEntries.every(
          (e) => (paidByEntry.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n),
        ) &&
        latestPayments.some((p) => p.status === 'PAID');

      const updatedRun: PayrollRun = {
        ...run,
        status: allFinalized ? (allPaid ? 'PAID' : 'FINALIZED') : run.status,
        finalizedAt: allFinalized ? (run.finalizedAt ?? now) : run.finalizedAt,
        finalizedByUserId: allFinalized ? (run.finalizedByUserId ?? ctx.actorUserId) : run.finalizedByUserId,
        paidAt: allPaid ? (run.paidAt ?? now) : run.paidAt,
        version: run.version + 1,
        updatedAt: now,
      };
      await this.payrollRepo.saveRun(ctx, updatedRun, run.version, tx);

      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_ENTRY_FINALIZED',
          entityType: 'PayrollEntry',
          entityId: entry.id,
          afterJson: {
            employeeId: emp.id,
            period: formatYearMonth(run.year, run.month),
            netPayMinor: Number(entry.netPayMinor),
          },
        },
        tx,
      );
    });

    return this.getRunDetail(ctx, run.id);
  }

  /**
   * Record a full or partial salary payment against an employee's pending balance,
   * allocated oldest unpaid month first (FIFO) or per manual month allocation.
   */
  async recordAllocatedSalaryPayment(
    ctx: OrgContext,
    input: RecordAllocatedSalaryPaymentRequest,
  ): Promise<SalaryPaymentBatchDto> {
    authorizePermission(ctx, 'payroll:payments:manage', 'Only Owner or Admin may record salary payments.');

    const paymentDate = asLocalDate(input.paymentDate);
    const trimmedIdem = input.idempotencyKey?.trim() || null;
    const referenceNumber = input.referenceNumber?.trim() || null;
    const remarks = input.remarks?.trim() || null;
    const now = this.clock.now();
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date(`${paymentDate}T12:00:00.000Z`);

    return this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (trimmedIdem) {
        const existingFirst = await this.payrollRepo.findSalaryPaymentByIdempotencyKey(
          ctx,
          trimmedIdem,
          tx,
        );
        if (existingFirst) {
          const [batchRows, emp, runsPage, allEmpEntries, allEmpPayments] = await Promise.all([
            existingFirst.paymentBatchId
              ? this.payrollRepo.listSalaryPaymentsByBatchId(ctx, existingFirst.paymentBatchId, tx)
              : Promise.resolve([existingFirst]),
            this.employeeRepo.findById(ctx, existingFirst.employeeId),
            this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 300 }),
            this.payrollRepo.listEntriesForEmployee(ctx, existingFirst.employeeId, tx),
            this.payrollRepo.listSalaryPayments(ctx, { employeeId: existingFirst.employeeId }, tx),
          ]);
          return this.buildBatchDto(
            batchRows,
            emp ?? undefined,
            runsPage.items,
            allEmpEntries,
            allEmpPayments,
          );
        }
      }

      const [employee, runsPage, empEntries] = await Promise.all([
        this.employeeRepo.findById(ctx, input.employeeId),
        this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 300 }),
        this.payrollRepo.listEntriesForEmployee(ctx, input.employeeId, tx),
      ]);
      if (!employee) {
        throw new AppError('NOT_FOUND', 'Employee not found.');
      }

      const runsById = new Map(runsPage.items.map((r) => [r.id, r]));
      const candidateEntries = empEntries.filter((entry) => {
        const parent = runsById.get(entry.payrollRunId);
        return Boolean(parent && parent.status !== 'VOIDED' && isPayrollEntryFinalized(entry, parent));
      });

      if (candidateEntries.length === 0) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'No finalized payroll months exist for this employee yet.',
        );
      }

      // Deterministic lock ordering to avoid deadlocks under concurrent payments
      const sortedIdsToLock = [...candidateEntries.map((e) => e.id)].sort();
      for (const idToLock of sortedIdsToLock) {
        await this.payrollRepo.lockEntryForPayment(ctx, idToLock, tx);
      }

      // Reload payments & entries strictly after acquiring locks
      const [freshEntries, existingPayments] = await Promise.all([
        this.payrollRepo.listEntriesForEmployee(ctx, input.employeeId, tx),
        this.payrollRepo.listSalaryPayments(ctx, { employeeId: input.employeeId }, tx),
      ]);

      const paidByEntry = new Map<string, bigint>();
      for (const p of existingPayments) {
        if (p.status === 'PAID') {
          paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        }
      }

      const unpaidCandidates = freshEntries
        .map((entry) => {
          const run = runsById.get(entry.payrollRunId);
          if (!run || run.status === 'VOIDED' || !isPayrollEntryFinalized(entry, run)) {
            return null;
          }
          const paid = paidByEntry.get(entry.id) ?? 0n;
          const remaining = entry.netPayMinor > paid ? entry.netPayMinor - paid : 0n;
          if (remaining <= 0n) return null;
          return {
            entry,
            run,
            payrollEntryId: entry.id,
            payrollRunId: run.id,
            year: run.year,
            month: run.month,
            remainingAmountMinor: remaining,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => compareYearMonth(a.year, a.month, b.year, b.month));

      const totalOutstandingMinor = unpaidCandidates.reduce(
        (sum, item) => sum + item.remainingAmountMinor,
        0n,
      );
      if (totalOutstandingMinor <= 0n) {
        throw new AppError('CONFLICT', 'All finalized salary months for this employee are already paid.');
      }

      const requestedTotal = BigInt(input.amountMinor);
      if (requestedTotal <= 0n) {
        throw new AppError('VALIDATION_ERROR', 'Payment amount must be greater than zero.');
      }
      if (requestedTotal > totalOutstandingMinor) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          `Payment amount (${(Number(requestedTotal) / 100).toFixed(2)}) exceeds total outstanding salary balance (${(Number(totalOutstandingMinor) / 100).toFixed(2)}).`,
        );
      }

      const candidateById = new Map(unpaidCandidates.map((c) => [c.payrollEntryId, c]));
      let computedAllocations: {
        payrollEntryId: string;
        payrollRunId: string;
        year: number;
        month: number;
        amountMinor: bigint;
        remainingAfterMinor: bigint;
      }[];

      if (input.allocationMode === 'MANUAL') {
        const manualItems = input.allocations ?? [];
        const tempAlloc: typeof computedAllocations = [];
        for (const item of manualItems) {
          const candidate = candidateById.get(item.payrollEntryId);
          if (!candidate) {
            throw new AppError(
              'BUSINESS_RULE_VIOLATION',
              'Manual allocation contains an entry that is not finalized, does not belong to this employee, or is already paid in full.',
            );
          }
          const allocAmount = BigInt(item.amountMinor);
          if (allocAmount > candidate.remainingAmountMinor) {
            throw new AppError(
              'BUSINESS_RULE_VIOLATION',
              `Allocated amount for ${formatYearMonth(candidate.year, candidate.month)} exceeds its remaining balance (${(Number(candidate.remainingAmountMinor) / 100).toFixed(2)}).`,
            );
          }
          tempAlloc.push({
            payrollEntryId: candidate.payrollEntryId,
            payrollRunId: candidate.payrollRunId,
            year: candidate.year,
            month: candidate.month,
            amountMinor: allocAmount,
            remainingAfterMinor: candidate.remainingAmountMinor - allocAmount,
          });
        }
        computedAllocations = tempAlloc.sort((a, b) => compareYearMonth(a.year, a.month, b.year, b.month));
      } else {
        computedAllocations = allocatePaymentOldestFirst(unpaidCandidates, requestedTotal).map((a) => ({
          payrollEntryId: a.payrollEntryId,
          payrollRunId: a.payrollRunId,
          year: a.year,
          month: a.month,
          amountMinor: a.amountMinor,
          remainingAfterMinor: a.remainingAfterMinor,
        }));
      }

      const paymentBatchId = this.ids.nextId();
      const currency = unpaidCandidates[0]!.run.currency;
      const createdPayments: SalaryPayment[] = [];
      const touchedRunIds = new Set<string>();

      for (let idx = 0; idx < computedAllocations.length; idx++) {
        const alloc = computedAllocations[idx]!;
        const candidate = candidateById.get(alloc.payrollEntryId)!;
        const rowIdemKey = trimmedIdem
          ? idx === 0
            ? trimmedIdem
            : `${trimmedIdem}::${idx}`
          : null;

        const paymentRow: SalaryPayment = {
          id: this.ids.nextId(),
          payrollRunId: alloc.payrollRunId,
          payrollEntryId: alloc.payrollEntryId,
          employeeId: input.employeeId,
          currency: candidate.run.currency,
          amountMinor: alloc.amountMinor,
          paymentDate,
          paymentMethod: input.paymentMethod,
          allocationMode: input.allocationMode,
          paymentBatchId,
          status: 'PAID',
          referenceNumber,
          remarks,
          paidAt,
          failureReason: null,
          processedByUserId: ctx.actorUserId,
          idempotencyKey: rowIdemKey,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        await this.payrollRepo.saveSalaryPayment(ctx, paymentRow, undefined, tx);
        createdPayments.push(paymentRow);
        touchedRunIds.add(alloc.payrollRunId);

        if (alloc.remainingAfterMinor === 0n && candidate.entry.status !== 'PAID') {
          await this.payrollRepo.saveEntry(
            ctx,
            {
              ...candidate.entry,
              status: 'PAID',
              finalizedAt: candidate.entry.finalizedAt ?? candidate.run.finalizedAt ?? now,
              updatedAt: now,
            },
            tx,
          );
        }
      }

      // Transition touched PayrollRuns to PAID when every entry in that run is finalized and paid in full
      for (const runId of touchedRunIds) {
        const freshRun = await this.payrollRepo.findRunById(ctx, runId, tx);
        if (!freshRun || freshRun.status !== 'FINALIZED') continue;
        const [runEntries, runPayments] = await Promise.all([
          this.payrollRepo.listEntriesForRun(ctx, runId, tx),
          this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: runId }, tx),
        ]);
        const paidMap = new Map<string, bigint>();
        for (const p of runPayments) {
          if (p.status === 'PAID') {
            paidMap.set(p.payrollEntryId, (paidMap.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
          }
        }
        const allFinalized = runEntries.every((e) => isPayrollEntryFinalized(e, freshRun));
        const allSettled =
          allFinalized &&
          runEntries.every(
            (e) => (paidMap.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n),
          );
        if (allSettled) {
          await this.payrollRepo.saveRun(
            ctx,
            {
              ...freshRun,
              status: 'PAID',
              paidAt,
              version: freshRun.version + 1,
              updatedAt: now,
            },
            freshRun.version,
            tx,
          );
        }
      }

      const allocatedSummary = computedAllocations.map((a) => ({
        period: formatYearMonth(a.year, a.month),
        payrollEntryId: a.payrollEntryId,
        amountMinor: Number(a.amountMinor),
        remainingAfterMinor: Number(a.remainingAfterMinor),
      }));

      await this.audit.record(
        ctx,
        {
          action: 'SALARY_PAYMENT_BATCH_RECORDED',
          entityType: 'SalaryPayment',
          entityId: paymentBatchId,
          afterJson: {
            employeeId: input.employeeId,
            employeeCode: employee.employeeCode,
            paymentDate,
            paymentMethod: input.paymentMethod,
            allocationMode: input.allocationMode,
            totalAmountMinor: Number(requestedTotal),
            referenceNumber,
            remarks,
            allocations: allocatedSummary,
          },
        },
        tx,
      );

      if (this.notifications) {
        await this.notifications.notifySalaryPayment(
          ctx,
          {
            employeeId: input.employeeId,
            amountFormatted: formatMoneyFromMinor(requestedTotal, currency),
            paymentMethod: input.paymentMethod,
            referenceNumber,
            settlementStatus: requestedTotal >= totalOutstandingMinor ? 'PAID' : 'PARTIAL',
            payrollRunId: createdPayments[0]!.payrollRunId,
          },
          tx,
        );
      }

      const allAfterPayments = [...existingPayments, ...createdPayments];
      return this.buildBatchDto(
        createdPayments,
        employee,
        runsPage.items,
        freshEntries,
        allAfterPayments,
      );
    });
  }

  private buildBatchDto(
    batchPayments: readonly SalaryPayment[],
    employee: Employee | undefined,
    runs: readonly PayrollRun[],
    employeeEntries: readonly PayrollEntry[],
    allEmployeePayments: readonly SalaryPayment[],
  ): SalaryPaymentBatchDto {
    const runsById = new Map(runs.map((r) => [r.id, r]));
    const entriesById = new Map(employeeEntries.map((e) => [e.id, e]));
    const first = batchPayments[0]!;
    const paidByEntry = new Map<string, bigint>();
    for (const p of allEmployeePayments) {
      if (p.status === 'PAID') {
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
      }
    }

    const sortedBatch = [...batchPayments].sort((a, b) => {
      const ra = runsById.get(a.payrollRunId);
      const rb = runsById.get(b.payrollRunId);
      if (!ra || !rb) return 0;
      return compareYearMonth(ra.year, ra.month, rb.year, rb.month);
    });

    const totalAmountMinor = sortedBatch.reduce((s, p) => s + Number(p.amountMinor), 0);
    const allocations: SalaryPaymentAllocationItemDto[] = sortedBatch.map((p) => {
      const run = runsById.get(p.payrollRunId);
      const entry = entriesById.get(p.payrollEntryId);
      const totalPaid = paidByEntry.get(p.payrollEntryId) ?? p.amountMinor;
      const netPay = entry?.netPayMinor ?? totalPaid;
      const remaining = netPay > totalPaid ? netPay - totalPaid : 0n;
      const paymentStatus = derivePaymentSettlementStatus(netPay, totalPaid, true);
      const year = run?.year ?? Number(p.paymentDate.slice(0, 4));
      const month = run?.month ?? Number(p.paymentDate.slice(5, 7));
      return {
        paymentId: p.id,
        payrollRunId: p.payrollRunId,
        payrollEntryId: p.payrollEntryId,
        year,
        month,
        period: formatYearMonth(year, month),
        amountMinor: Number(p.amountMinor),
        remainingAfterMinor: Number(remaining),
        paymentStatus,
      };
    });

    return {
      paymentBatchId: first.paymentBatchId ?? first.id,
      employeeId: first.employeeId,
      employeeCode: employee?.employeeCode,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      currency: first.currency,
      totalAmountMinor,
      paymentDate: first.paymentDate,
      paymentMethod: first.paymentMethod,
      allocationMode: first.allocationMode ?? 'SINGLE',
      referenceNumber: first.referenceNumber,
      remarks: first.remarks,
      processedByUserId: first.processedByUserId,
      allocatedMonthsLabel: allocations.map((a) => a.period).join(', '),
      allocations,
      payments: sortedBatch.map((p) => this.toPaymentDto(p, employee, runsById.get(p.payrollRunId))),
    };
  }

  /**
   * Month-wise salary ledger for a single employee (Admin/Owner see any employee + unprocessed
   * months readiness; Employee sees strictly their own ledger).
   */
  async getEmployeeSalaryLedger(
    ctx: OrgContext,
    employeeId: string,
  ): Promise<EmployeeSalaryLedgerDto> {
    const canReadAll =
      hasPermission(ctx, 'payroll:read_all') ||
      hasPermission(ctx, 'payroll:payments:manage') ||
      hasPermission(ctx, 'reports:payroll:read');
    if (!canReadAll && employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own salary ledger.');
    }

    const [
      employee,
      settings,
      departments,
      designations,
      runsPage,
      empEntries,
      empPayments,
      empPayslipsPage,
      empAdvancesPage,
      empPackages,
    ] = await Promise.all([
      this.employeeRepo.findById(ctx, employeeId),
      this.companyRepo.getOrganisationSettings(),
      this.companyRepo.listDepartments(ctx),
      this.companyRepo.listDesignations(ctx),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 300 }),
      this.payrollRepo.listEntriesForEmployee(ctx, employeeId),
      this.payrollRepo.listSalaryPayments(ctx, { employeeId }),
      this.payrollRepo.listPayslips(ctx, { employeeId }, { page: 1, pageSize: 300 }),
      this.payrollRepo.listAdvances(ctx, { employeeId }, { page: 1, pageSize: 300 }),
      this.employeeRepo.listSalaryPackages(ctx, employeeId),
    ]);

    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
    const desigMap = new Map(designations.map((d) => [d.id, d.title]));
    const runsById = new Map(runsPage.items.map((r) => [r.id, r]));
    const runByPeriodKey = new Map<string, PayrollRun>();
    for (const r of runsPage.items) {
      if (r.status !== 'VOIDED') {
        runByPeriodKey.set(formatYearMonth(r.year, r.month), r);
      }
    }

    const payslipByEntry = new Map<string, Payslip>();
    for (const slip of empPayslipsPage.items) {
      payslipByEntry.set(slip.payrollEntryId, slip);
    }

    const paidByEntry = new Map<string, bigint>();
    const latestPaymentDateByEntry = new Map<string, string>();
    let overallLatestPaymentDate: string | null = null;
    for (const p of empPayments) {
      if (p.status === 'PAID') {
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        const existingDate = latestPaymentDateByEntry.get(p.payrollEntryId);
        if (!existingDate || p.paymentDate > existingDate) {
          latestPaymentDateByEntry.set(p.payrollEntryId, p.paymentDate);
        }
        if (!overallLatestPaymentDate || p.paymentDate > overallLatestPaymentDate) {
          overallLatestPaymentDate = p.paymentDate;
        }
      }
    }

    const processedPeriodKeys = new Set<string>();
    const months: SalaryLedgerMonthRowDto[] = [];

    let totalPayableMinor = 0n;
    let totalPaidMinor = 0n;
    let totalOutstandingMinor = 0n;
    let finalizedMonthsCount = 0;
    let unpaidMonthsCount = 0;
    let draftMonthsCount = 0;

    for (const entry of empEntries) {
      const run = runsById.get(entry.payrollRunId);
      if (!run || run.status === 'VOIDED') continue;

      const period = formatYearMonth(run.year, run.month);
      processedPeriodKeys.add(period);

      const isFinalized = isPayrollEntryFinalized(entry, run);
      const paid = paidByEntry.get(entry.id) ?? 0n;
      const remaining = isFinalized
        ? entry.netPayMinor > paid
          ? entry.netPayMinor - paid
          : 0n
        : 0n;
      const paymentStatus = derivePaymentSettlementStatus(entry.netPayMinor, paid, isFinalized);

      if (isFinalized) {
        finalizedMonthsCount++;
        totalPayableMinor += entry.netPayMinor;
        totalPaidMinor += paid;
        totalOutstandingMinor += remaining;
        if (remaining > 0n) unpaidMonthsCount++;
      } else {
        draftMonthsCount++;
      }

      months.push({
        payrollRunId: run.id,
        payrollEntryId: entry.id,
        year: run.year,
        month: run.month,
        period,
        monthLabel: formatMonthLabel(run.year, run.month),
        entryStatus: entry.status ?? (isFinalized ? 'FINALIZED' : run.status),
        isFinalized,
        finalizedAt: (entry.finalizedAt ?? run.finalizedAt)?.toISOString() ?? null,
        monthlySalaryMinor: Number(entry.monthlySalaryMinor),
        dailySalaryMinor: Number(entry.dailySalaryMinor),
        presentDays: entry.presentDays,
        halfDays: entry.halfDays,
        absentDays: entry.absentDays,
        paidLeaveDays: entry.paidLeaveDaysHalf / 2,
        unpaidLeaveDays: entry.unpaidLeaveDaysHalf / 2,
        holidayDays: entry.holidayDays,
        payableDays: entry.payableDaysHalf / 2,
        attendanceSalaryMinor: Number(entry.attendanceSalaryMinor),
        bonusMinor: Number(entry.bonusMinor),
        advanceDeductedMinor: Number(entry.advanceDeductedMinor),
        otherDeductionsMinor: Number(entry.otherDeductionsMinor),
        grossEarningsMinor: Number(entry.grossEarningsMinor),
        totalDeductionsMinor: Number(entry.totalDeductionsMinor),
        netPayMinor: Number(entry.netPayMinor),
        paidAmountMinor: Number(paid),
        remainingAmountMinor: Number(remaining),
        paymentStatus,
        latestPaymentDate: latestPaymentDateByEntry.get(entry.id) ?? null,
        payslipId: payslipByEntry.get(entry.id)?.id ?? null,
        warnings: entry.warningsJson ?? [],
      });
    }

    months.sort((a, b) => compareYearMonth(a.year, a.month, b.year, b.month));

    // Compute unprocessed pending months up to current Asia/Kolkata calendar month (for Admin/Owner visibility too)
    const todayLocal = toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone);
    const currentYm = parseYearMonthFromLocalDate(todayLocal);
    const effectiveEndDate =
      employee.terminationDate && employee.terminationDate < todayLocal
        ? employee.terminationDate
        : todayLocal;
    const endYm = parseYearMonthFromLocalDate(effectiveEndDate);
    const startYm = clampPeriodStart(parseYearMonthFromLocalDate(employee.joiningDate), endYm, 36);

    const candidateUnprocessedPeriods: Array<{
      year: number;
      month: number;
      period: string;
      periodStart: string;
      periodEnd: string;
    }> = [];

    if (employee.status !== 'INVITED' && employee.joiningDate <= effectiveEndDate) {
      let cursor = { ...startYm };
      while (compareYearMonth(cursor.year, cursor.month, endYm.year, endYm.month) <= 0) {
        const periodKey = formatYearMonth(cursor.year, cursor.month);
        if (!processedPeriodKeys.has(periodKey)) {
          const bounds = buildPeriodBounds(cursor.year, cursor.month);
          candidateUnprocessedPeriods.push({
            year: cursor.year,
            month: cursor.month,
            period: periodKey,
            periodStart: bounds.periodStart,
            periodEnd: bounds.periodEnd,
          });
        }
        cursor = advanceYearMonth(cursor.year, cursor.month);
      }
    }

    const attCountsByMonth = new Map<string, number>();
    if (candidateUnprocessedPeriods.length > 0 && canReadAll) {
      const rangeStart = asLocalDate(candidateUnprocessedPeriods[0]!.periodStart);
      const rangeEnd = asLocalDate(
        candidateUnprocessedPeriods[candidateUnprocessedPeriods.length - 1]!.periodEnd,
      );
      const attPage = await this.attendanceRepo.listRecords(
        ctx,
        { employeeId: employee.id, fromDate: rangeStart, toDate: rangeEnd },
        { page: 1, pageSize: 5000 },
      );
      for (const rec of attPage.items) {
        const ymKey = rec.attendanceDate.slice(0, 7);
        attCountsByMonth.set(ymKey, (attCountsByMonth.get(ymKey) ?? 0) + 1);
      }
    }

    const weeklyOffSet = new Set(settings?.weeklyOffDays ?? [0]);
    const unprocessedMonths: UnprocessedPendingMonthDto[] = candidateUnprocessedPeriods.map((item) => {
      const pkg = this.resolveEffectivePackageForPeriod(empPackages, item.periodStart, item.periodEnd);
      const existingPeriodRun = runByPeriodKey.get(item.period) ?? null;

      const attCount = attCountsByMonth.get(item.period) ?? 0;
      const effectiveWinStart =
        employee.joiningDate > item.periodStart ? employee.joiningDate : item.periodStart;
      const effectiveWinEnd =
        effectiveEndDate < item.periodEnd ? effectiveEndDate : item.periodEnd;
      const expectedWorkingDays = enumeratePeriodDates(
        asLocalDate(item.periodStart),
        asLocalDate(item.periodEnd),
      ).filter((d) => {
        if (d < effectiveWinStart || d > effectiveWinEnd) return false;
        const dow = new Date(`${d}T00:00:00.000Z`).getUTCDay();
        return !weeklyOffSet.has(dow);
      }).length;

      const hasSalaryPackage = Boolean(pkg);
      const hasMissingAttendance = canReadAll && expectedWorkingDays > 0 && attCount === 0;

      let readiness: UnprocessedMonthReadiness = 'READY';
      if (!hasSalaryPackage && hasMissingAttendance) readiness = 'MISSING_SALARY_AND_ATTENDANCE';
      else if (!hasSalaryPackage) readiness = 'MISSING_SALARY';
      else if (hasMissingAttendance) readiness = 'MISSING_ATTENDANCE';

      const notices: string[] = [];
      if (!hasSalaryPackage) {
        notices.push(`No effective salary package found for ${formatMonthLabel(item.year, item.month)}.`);
      }
      if (hasMissingAttendance) {
        notices.push(`No attendance records logged for ${formatMonthLabel(item.year, item.month)}.`);
      }
      if (compareYearMonth(item.year, item.month, currentYm.year, currentYm.month) < 0) {
        notices.push('Past month pending payroll calculation.');
      }

      const pendingAdvanceMinor = empAdvancesPage.items
        .filter(
          (a) =>
            a.status !== 'DEDUCTED' &&
            a.remainingBalanceMinor > 0n &&
            compareYearMonth(a.applicableYear, a.applicableMonth, item.year, item.month) <= 0,
        )
        .reduce((s, a) => s + a.remainingBalanceMinor, 0n);

      return {
        year: item.year,
        month: item.month,
        period: item.period,
        monthLabel: formatMonthLabel(item.year, item.month),
        periodStart: item.periodStart,
        periodEnd: item.periodEnd,
        hasPayrollRunForPeriod: Boolean(existingPeriodRun),
        existingRunId: existingPeriodRun?.id ?? null,
        existingRunStatus: existingPeriodRun?.status ?? null,
        hasSalaryPackage,
        effectiveMonthlySalaryMinor: pkg ? Number(pkg.monthlyCtcMinor) : null,
        attendanceRecordCount: attCount,
        expectedAttendanceWindowDays: expectedWorkingDays,
        hasMissingAttendance,
        pendingAdvanceMinor: Number(pendingAdvanceMinor),
        readiness,
        notices,
      };
    });

    const pendingAdvanceBalanceMinor = empAdvancesPage.items
      .filter((a) => a.status !== 'DEDUCTED' && a.remainingBalanceMinor > 0n)
      .reduce((s, a) => s + a.remainingBalanceMinor, 0n);

    return {
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        fullName: `${employee.firstName} ${employee.lastName}`.trim(),
        departmentName: employee.departmentId ? (deptMap.get(employee.departmentId) ?? 'General') : 'General',
        designationTitle: employee.designationId ? (desigMap.get(employee.designationId) ?? 'Staff') : 'Staff',
        joiningDate: employee.joiningDate,
        terminationDate: employee.terminationDate,
        status: employee.status,
      },
      currency: settings?.currency ?? 'INR',
      summary: {
        totalPayableMinor: Number(totalPayableMinor),
        totalPaidMinor: Number(totalPaidMinor),
        totalOutstandingMinor: Number(totalOutstandingMinor),
        finalizedMonthsCount,
        unpaidMonthsCount,
        draftMonthsCount,
        unprocessedMonthsCount: unprocessedMonths.length,
        latestPaymentDate: overallLatestPaymentDate,
        pendingAdvanceBalanceMinor: Number(pendingAdvanceBalanceMinor),
      },
      months,
      unprocessedMonths,
      payments: empPayments.map((p) => this.toPaymentDto(p, employee, runsById.get(p.payrollRunId))),
      advances: empAdvancesPage.items.map((a) => this.toAdvanceDto(a, employee)),
    };
  }

  /**
   * Consolidated all-employee outstanding salary ledger & pending months summary (zero N+1).
   */
  async getSalaryLedgerOverview(
    ctx: OrgContext,
    filter?: {
      readonly employeeId?: string;
      readonly status?: 'ALL' | 'PENDING' | 'PARTIAL' | 'PAID' | 'OVERDUE';
      readonly search?: string;
    },
  ): Promise<SalaryLedgerOverviewDto> {
    authorizeAnyPermission(
      ctx,
      ['payroll:read_all', 'payroll:payments:manage', 'reports:payroll:read'],
      'Only Owner or Admin may view consolidated salary ledgers.',
    );

    const todayLocal = toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone);
    const currentYm = parseYearMonthFromLocalDate(todayLocal);

    const [settings, departments, employeesPage, runsPage, payments, advancesPage] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      this.companyRepo.listDepartments(ctx),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 300 }),
      this.payrollRepo.listSalaryPayments(ctx, {}),
      this.payrollRepo.listAdvances(ctx, {}, { page: 1, pageSize: 1000 }),
    ]);

    const nonVoidRuns = runsPage.items.filter((r) => r.status !== 'VOIDED');
    const runsById = new Map(nonVoidRuns.map((r) => [r.id, r]));
    const allEntries =
      nonVoidRuns.length > 0
        ? await this.payrollRepo.listEntriesForRuns(
            ctx,
            nonVoidRuns.map((r) => r.id),
          )
        : [];

    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));

    const entriesByEmp = new Map<string, PayrollEntry[]>();
    for (const entry of allEntries) {
      if (!runsById.has(entry.payrollRunId)) continue;
      const list = entriesByEmp.get(entry.employeeId);
      if (list) list.push(entry);
      else entriesByEmp.set(entry.employeeId, [entry]);
    }

    const paidByEntry = new Map<string, bigint>();
    const latestPaymentDateByEmp = new Map<string, string>();
    for (const p of payments) {
      if (p.status === 'PAID') {
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        const prevDate = latestPaymentDateByEmp.get(p.employeeId);
        if (!prevDate || p.paymentDate > prevDate) {
          latestPaymentDateByEmp.set(p.employeeId, p.paymentDate);
        }
      }
    }

    const advBalanceByEmp = new Map<string, bigint>();
    for (const adv of advancesPage.items) {
      if (adv.status !== 'DEDUCTED' && adv.remainingBalanceMinor > 0n) {
        advBalanceByEmp.set(
          adv.employeeId,
          (advBalanceByEmp.get(adv.employeeId) ?? 0n) + adv.remainingBalanceMinor,
        );
      }
    }

    const searchLower = filter?.search?.trim().toLowerCase() ?? '';
    const summaries = employeesPage.items
      .filter((emp) => {
        if (filter?.employeeId && emp.id !== filter.employeeId) return false;
        const hasEntries = (entriesByEmp.get(emp.id)?.length ?? 0) > 0;
        if (emp.status === 'INVITED' && !hasEntries) return false;
        if (emp.archivedAt && !hasEntries) return false;
        if (searchLower) {
          const deptName = emp.departmentId ? (deptMap.get(emp.departmentId) ?? '') : '';
          const match =
            emp.employeeCode.toLowerCase().includes(searchLower) ||
            `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(searchLower) ||
            deptName.toLowerCase().includes(searchLower);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
      .map((emp) => {
        const list = entriesByEmp.get(emp.id) ?? [];
        const processedPeriods = new Set<string>();
        let finalizedMonthsCount = 0;
        let unpaidMonthsCount = 0;
        let draftMonthsCount = 0;
        let totalPayable = 0n;
        let totalPaid = 0n;
        let totalOutstanding = 0n;
        let oldestUnpaid: { year: number; month: number; period: string } | null = null;
        let isOverdue = false;

        for (const entry of list) {
          const run = runsById.get(entry.payrollRunId);
          if (!run) continue;
          const period = formatYearMonth(run.year, run.month);
          processedPeriods.add(period);
          const isFinalized = isPayrollEntryFinalized(entry, run);
          if (!isFinalized) {
            draftMonthsCount++;
            continue;
          }

          finalizedMonthsCount++;
          const paid = paidByEntry.get(entry.id) ?? 0n;
          const remaining = entry.netPayMinor > paid ? entry.netPayMinor - paid : 0n;
          totalPayable += entry.netPayMinor;
          totalPaid += paid;
          totalOutstanding += remaining;

          if (remaining > 0n) {
            unpaidMonthsCount++;
            if (
              !oldestUnpaid ||
              compareYearMonth(run.year, run.month, oldestUnpaid.year, oldestUnpaid.month) < 0
            ) {
              oldestUnpaid = { year: run.year, month: run.month, period };
            }
            if (compareYearMonth(run.year, run.month, currentYm.year, currentYm.month) < 0) {
              isOverdue = true;
            }
          }
        }

        if (unpaidMonthsCount >= 2 && totalOutstanding > 0n) {
          isOverdue = true;
        }

        // Count unprocessed months between joiningDate (max 36 months) and termination/today
        let unprocessedMonthsCount = 0;
        if (emp.status !== 'INVITED' && emp.joiningDate <= todayLocal) {
          const effectiveEnd =
            emp.terminationDate && emp.terminationDate < todayLocal ? emp.terminationDate : todayLocal;
          const endYm = parseYearMonthFromLocalDate(effectiveEnd);
          let cur = clampPeriodStart(parseYearMonthFromLocalDate(emp.joiningDate), endYm, 36);
          while (compareYearMonth(cur.year, cur.month, endYm.year, endYm.month) <= 0) {
            if (!processedPeriods.has(formatYearMonth(cur.year, cur.month))) {
              unprocessedMonthsCount++;
            }
            cur = advanceYearMonth(cur.year, cur.month);
          }
        }

        const overallPaymentStatus:
          | 'PENDING'
          | 'PARTIAL'
          | 'PAID'
          | 'NO_FINALIZED_PAYROLL' =
          finalizedMonthsCount === 0
            ? 'NO_FINALIZED_PAYROLL'
            : totalOutstanding <= 0n
              ? 'PAID'
              : totalPaid > 0n
                ? 'PARTIAL'
                : 'PENDING';

        return {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: `${emp.firstName} ${emp.lastName}`.trim(),
          departmentName: emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
          status: emp.status,
          finalizedMonthsCount,
          unpaidMonthsCount,
          draftMonthsCount,
          unprocessedMonthsCount,
          totalPayableMinor: Number(totalPayable),
          totalPaidMinor: Number(totalPaid),
          totalOutstandingMinor: Number(totalOutstanding),
          latestPaymentDate: latestPaymentDateByEmp.get(emp.id) ?? null,
          pendingAdvanceBalanceMinor: Number(advBalanceByEmp.get(emp.id) ?? 0n),
          oldestUnpaidPeriod: oldestUnpaid?.period ?? null,
          isOverdue,
          overallPaymentStatus,
        };
      })
      .filter((row) => {
        if (!filter?.status || filter.status === 'ALL') return true;
        if (filter.status === 'OVERDUE') return row.isOverdue;
        return row.overallPaymentStatus === filter.status;
      });

    const totalPayableMinor = summaries.reduce((s, r) => s + r.totalPayableMinor, 0);
    const totalPaidMinor = summaries.reduce((s, r) => s + r.totalPaidMinor, 0);
    const totalOutstandingMinor = summaries.reduce((s, r) => s + r.totalOutstandingMinor, 0);

    return {
      currency: settings?.currency ?? 'INR',
      asOfDate: todayLocal,
      totals: {
        totalPayableMinor,
        totalPaidMinor,
        totalOutstandingMinor,
        employeesWithOutstandingCount: summaries.filter((r) => r.totalOutstandingMinor > 0).length,
        overdueEmployeesCount: summaries.filter((r) => r.isOverdue).length,
        unprocessedEmployeeMonthsCount: summaries.reduce((s, r) => s + r.unprocessedMonthsCount, 0),
      },
      employees: summaries,
      recentPayments: payments
        .filter((p) => (!filter?.employeeId || p.employeeId === filter.employeeId))
        .slice(0, 100)
        .map((p) => this.toPaymentDto(p, empMap.get(p.employeeId), runsById.get(p.payrollRunId))),
    };
  }

  private async rollbackAdvanceRepaymentsWithinTx(
    ctx: OrgContext,
    entryIds: readonly string[],
    runPeriod: { readonly year: number; readonly month: number },
    now: Date,
    tx: TransactionScope,
  ): Promise<number> {
    if (entryIds.length === 0) return 0;
    const repayments = await this.payrollRepo.listAdvanceRepaymentsForEntries(ctx, entryIds, tx);
    if (repayments.length === 0) return 0;

    const restoredByAdvanceId = new Map<string, bigint>();
    for (const rep of repayments) {
      restoredByAdvanceId.set(
        rep.advanceId,
        (restoredByAdvanceId.get(rep.advanceId) ?? 0n) + rep.amountMinor,
      );
    }

    const advances = await this.payrollRepo.listAdvancesByIds(
      ctx,
      Array.from(restoredByAdvanceId.keys()),
      tx,
    );
    for (const adv of advances) {
      const credit = restoredByAdvanceId.get(adv.id) ?? 0n;
      const sum = adv.remainingBalanceMinor + credit;
      const nextRemaining = sum > adv.principalAmountMinor ? adv.principalAmountMinor : sum;
      const nextStatus =
        nextRemaining >= adv.principalAmountMinor ? ('ISSUED' as const) : ('PARTIALLY_RECOVERED' as const);
      const advDateYm = parseYearMonthFromLocalDate(adv.advanceDate);
      const targetYm =
        compareYearMonth(advDateYm.year, advDateYm.month, runPeriod.year, runPeriod.month) < 0
          ? runPeriod
          : advDateYm;

      await this.payrollRepo.saveAdvance(
        ctx,
        {
          ...adv,
          remainingBalanceMinor: nextRemaining,
          status: nextStatus,
          applicableYear: targetYm.year,
          applicableMonth: targetYm.month,
          deductedAt: null,
          version: adv.version + 1,
          updatedAt: now,
        },
        adv.version,
        tx,
      );
    }

    await this.payrollRepo.deleteAdvanceRepaymentsForEntries(ctx, entryIds, tx);
    return advances.length;
  }

  async deleteAdvance(ctx: OrgContext, advanceId: string): Promise<{ deletedId: string }> {
    authorizePermission(
      ctx,
      'payroll:advances:manage',
      'Only Owner or Admin may delete salary advances.',
    );

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const adv = await this.payrollRepo.findAdvanceById(ctx, advanceId, tx);
      if (!adv) {
        throw new AppError('NOT_FOUND', 'Salary advance not found.');
      }

      const repayments = await this.payrollRepo.listAdvanceRepayments(ctx, adv.id, tx);
      if (
        repayments.length > 0 ||
        adv.status === 'DEDUCTED' ||
        adv.status === 'PARTIALLY_RECOVERED' ||
        adv.remainingBalanceMinor < adv.principalAmountMinor
      ) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          'Cannot delete an advance that already has finalized payroll deductions. Delete the linked payslip or payroll entry first.',
        );
      }

      await this.payrollRepo.deleteAdvance(ctx, adv.id, tx);
      await this.audit.record(
        ctx,
        {
          action: 'EMPLOYEE_ADVANCE_DELETED',
          entityType: 'EmployeeAdvance',
          entityId: adv.id,
          beforeJson: {
            employeeId: adv.employeeId,
            principalAmountMinor: Number(adv.principalAmountMinor),
            advanceDate: adv.advanceDate,
            applicablePeriod: formatYearMonth(adv.applicableYear, adv.applicableMonth),
            paymentMethod: adv.paymentMethod,
            referenceNumber: adv.referenceNumber,
            remarks: adv.remarks,
            status: adv.status,
          },
        },
        tx,
      );
    });

    return { deletedId: advanceId };
  }

  async deleteSalaryPayment(ctx: OrgContext, paymentId: string): Promise<{ deletedId: string }> {
    authorizePermission(
      ctx,
      'payroll:payments:manage',
      'Only Owner or Admin may delete salary payments.',
    );

    const now = this.clock.now();
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const payment = await this.payrollRepo.findSalaryPaymentById(ctx, paymentId, tx);
      if (!payment) {
        throw new AppError('NOT_FOUND', 'Salary payment record not found.');
      }

      await this.payrollRepo.lockEntryForPayment(ctx, payment.payrollEntryId, tx);

      const [entry, run, runEntries, runPayments] = await Promise.all([
        this.payrollRepo.findEntryById(ctx, payment.payrollEntryId, tx),
        this.payrollRepo.findRunById(ctx, payment.payrollRunId, tx),
        this.payrollRepo.listEntriesForRun(ctx, payment.payrollRunId, tx),
        this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: payment.payrollRunId }, tx),
      ]);

      await this.payrollRepo.deleteSalaryPayment(ctx, payment.id, tx);

      const remainingPayments = runPayments.filter(
        (p) => p.id !== payment.id && p.status === 'PAID',
      );
      const paidByEntry = new Map<string, bigint>();
      for (const p of remainingPayments) {
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
      }

      if (entry && entry.status === 'PAID') {
        const paidOnEntry = paidByEntry.get(entry.id) ?? 0n;
        if (entry.netPayMinor > 0n && paidOnEntry < entry.netPayMinor) {
          await this.payrollRepo.saveEntry(
            ctx,
            {
              ...entry,
              status: 'FINALIZED',
              finalizedAt: entry.finalizedAt ?? run?.finalizedAt ?? now,
              updatedAt: now,
            },
            tx,
          );
        }
      }

      if (run && run.status === 'PAID') {
        const allSettled =
          runEntries.length > 0 &&
          runEntries.every(
            (e) => (paidByEntry.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n),
          ) &&
          remainingPayments.length > 0;
        if (!allSettled) {
          await this.payrollRepo.saveRun(
            ctx,
            {
              ...run,
              status: 'FINALIZED',
              paidAt: null,
              version: run.version + 1,
              updatedAt: now,
            },
            run.version,
            tx,
          );
        }
      }

      await this.audit.record(
        ctx,
        {
          action: 'SALARY_PAYMENT_DELETED',
          entityType: 'SalaryPayment',
          entityId: payment.id,
          beforeJson: {
            employeeId: payment.employeeId,
            payrollRunId: payment.payrollRunId,
            payrollEntryId: payment.payrollEntryId,
            period: run ? formatYearMonth(run.year, run.month) : null,
            amountMinor: Number(payment.amountMinor),
            paymentDate: payment.paymentDate,
            paymentMethod: payment.paymentMethod,
            referenceNumber: payment.referenceNumber,
            remarks: payment.remarks,
          },
        },
        tx,
      );
    });

    return { deletedId: paymentId };
  }

  async deletePayrollEntry(
    ctx: OrgContext,
    entryId: string,
  ): Promise<{ deletedId: string; deletedRunId: string | null }> {
    authorizePermission(
      ctx,
      'payroll:manage',
      'Only Owner or Admin may delete payroll entries or payslips.',
    );

    const now = this.clock.now();
    return this.uow.runInOrgTransaction(ctx, async (tx) => {
      const entry = await this.payrollRepo.findEntryById(ctx, entryId, tx);
      if (!entry) {
        throw new AppError('NOT_FOUND', 'Payroll entry not found.');
      }

      await this.payrollRepo.lockEntryForPayment(ctx, entry.id, tx);

      const [run, runPayments] = await Promise.all([
        this.payrollRepo.findRunById(ctx, entry.payrollRunId, tx),
        this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: entry.payrollRunId }, tx),
      ]);
      const entryPayments = runPayments.filter((p) => p.payrollEntryId === entry.id);

      const restoredAdvanceCount = await this.rollbackAdvanceRepaymentsWithinTx(
        ctx,
        [entry.id],
        { year: run?.year ?? 2026, month: run?.month ?? 12 },
        now,
        tx,
      );

      await this.payrollRepo.deleteSalaryPaymentsForEntry(ctx, entry.id, tx);
      await this.payrollRepo.deletePayslipForEntry(ctx, entry.id, tx);
      await this.payrollRepo.deleteEntry(ctx, entry.id, tx);

      let deletedRunId: string | null = null;
      const remainingEntries = await this.payrollRepo.listEntriesForRun(ctx, entry.payrollRunId, tx);

      if (remainingEntries.length === 0 && run) {
        await this.payrollRepo.deleteRun(ctx, run.id, tx);
        deletedRunId = run.id;
      } else if (run) {
        const remainingPayments = runPayments.filter((p) => p.payrollEntryId !== entry.id && p.status === 'PAID');
        const paidByEntry = new Map<string, bigint>();
        for (const p of remainingPayments) {
          paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        }

        const totalGrossMinor = remainingEntries.reduce((s, e) => s + e.grossEarningsMinor, 0n);
        const totalDeductionsMinor = remainingEntries.reduce((s, e) => s + e.totalDeductionsMinor, 0n);
        const totalNetMinor = remainingEntries.reduce((s, e) => s + e.netPayMinor, 0n);
        const allFinalized = remainingEntries.every((e) => isPayrollEntryFinalized(e, run));
        const allSettled =
          allFinalized &&
          remainingEntries.every(
            (e) => (paidByEntry.get(e.id) ?? 0n) >= (e.netPayMinor > 0n ? e.netPayMinor : 0n),
          ) &&
          remainingPayments.length > 0;

        await this.payrollRepo.saveRun(
          ctx,
          {
            ...run,
            employeeCount: remainingEntries.length,
            totalGrossMinor,
            totalDeductionsMinor,
            totalNetMinor,
            status: allFinalized ? (allSettled ? 'PAID' : 'FINALIZED') : 'CALCULATED',
            paidAt: allSettled ? run.paidAt ?? now : null,
            version: run.version + 1,
            updatedAt: now,
          },
          run.version,
          tx,
        );
      }

      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_ENTRY_DELETED',
          entityType: 'PayrollEntry',
          entityId: entry.id,
          beforeJson: {
            payrollRunId: entry.payrollRunId,
            employeeId: entry.employeeId,
            period: run ? formatYearMonth(run.year, run.month) : null,
            netPayMinor: Number(entry.netPayMinor),
            deletedPaymentCount: entryPayments.length,
            restoredAdvanceCount,
            deletedRunAlso: Boolean(deletedRunId),
          },
        },
        tx,
      );

      return { deletedId: entry.id, deletedRunId };
    });
  }

  async deletePayrollRun(ctx: OrgContext, runId: string): Promise<{ deletedId: string }> {
    authorizePermission(ctx, 'payroll:manage', 'Only Owner or Admin may delete payroll runs.');

    const now = this.clock.now();
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const run = await this.payrollRepo.findRunById(ctx, runId, tx);
      if (!run) {
        throw new AppError('NOT_FOUND', 'Payroll run not found.');
      }

      const entries = await this.payrollRepo.listEntriesForRun(ctx, run.id, tx);
      const sortedIds = [...entries.map((e) => e.id)].sort();
      for (const id of sortedIds) {
        await this.payrollRepo.lockEntryForPayment(ctx, id, tx);
      }

      const payments = await this.payrollRepo.listSalaryPayments(ctx, { payrollRunId: run.id }, tx);
      const restoredAdvanceCount = await this.rollbackAdvanceRepaymentsWithinTx(
        ctx,
        entries.map((e) => e.id),
        { year: run.year, month: run.month },
        now,
        tx,
      );

      await this.payrollRepo.deleteSalaryPaymentsForRun(ctx, run.id, tx);
      await this.payrollRepo.deletePayslipsForRun(ctx, run.id, tx);
      for (const e of entries) {
        await this.payrollRepo.deleteEntry(ctx, e.id, tx);
      }
      await this.payrollRepo.deleteRun(ctx, run.id, tx);

      await this.audit.record(
        ctx,
        {
          action: 'PAYROLL_RUN_DELETED',
          entityType: 'PayrollRun',
          entityId: run.id,
          beforeJson: {
            period: formatYearMonth(run.year, run.month),
            status: run.status,
            employeeCount: entries.length,
            totalNetMinor: Number(run.totalNetMinor),
            deletedPaymentCount: payments.length,
            restoredAdvanceCount,
          },
        },
        tx,
      );
    });

    return { deletedId: runId };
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
      entryStatus: e.status ?? (isFinalized ? 'FINALIZED' : 'CALCULATED'),
      isFinalized,
      finalizedAt: e.finalizedAt?.toISOString() ?? null,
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
      allocationMode: p.allocationMode ?? 'SINGLE',
      paymentBatchId: p.paymentBatchId ?? null,
      status: p.status,
      referenceNumber: p.referenceNumber,
      remarks: p.remarks,
      paidAt: p.paidAt?.toISOString() ?? null,
      processedByUserId: p.processedByUserId ?? null,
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
