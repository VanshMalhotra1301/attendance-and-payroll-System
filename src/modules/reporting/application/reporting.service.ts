import { createHash } from 'node:crypto';
import type { ActivityLogRepository } from '@modules/audit/repository/activity-log.repository';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import {
  enumerateMonthDates,
  toLocalDateInTimezone,
} from '@modules/attendance/domain/attendance-evaluator';
import type { AttendanceRepository } from '@modules/attendance/repository/attendance.repository';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { Employee } from '@modules/employee/domain/employee';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import { computeAvailableHalfDays } from '@modules/leave/domain/leave';
import type { LeaveRepository } from '@modules/leave/repository/leave.repository';
import {
  compareYearMonth,
  derivePaymentSettlementStatus,
  formatYearMonth,
  isPayrollEntryFinalized,
  type PayrollRun,
} from '@modules/payroll/domain/payroll';
import { FIXED_DIVISOR_DAYS, roundScaledBigInt } from '@modules/payroll/domain/payroll-calculator';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import type {
  AdminAnalyticsDto,
  AnalyticsQuery,
  EmployeeOutstandingSummaryRowDto,
  EmployeePayableSummaryRowDto,
  ExportFormat,
  ReportChartPointDto,
  ReportColumnDto,
  ReportQuery,
  ReportRowDto,
  ReportSummaryMetricDto,
  ReportTableResultDto,
  ReportType,
} from '@shared/contracts';
import {
  asLocalDate,
  authorizeAnyPermission,
  authorizePermission,
  formatMoneyFromMinor,
  hasPermission,
  type Clock,
  type LocalDateString,
  type OrgContext,
} from '@shared/kernel';
import {
  buildAttendanceTrends,
  buildEmployeeAttendanceOverview,
  buildEmployeePayableSummary,
  buildPayrollTrends,
  computeDailyAttendanceSnapshot,
  computeMonthlyAttendancePercentage,
  computeTotalPresentDaysThisMonth,
} from '../domain/analytics-calculator';
import {
  generateReportPdfBytes,
  generateReportXlsxBytes,
  serializeReportCsv,
} from '../domain/tabular-export';

function formatMoney(minor: bigint | number, currency: string): string {
  return formatMoneyFromMinor(minor, currency);
}

function majorNumber(minor: bigint | number): number {
  return Math.round(Number(minor)) / 100;
}

const PAYROLL_REPORT_TYPES: ReadonlySet<ReportType> = new Set([
  'MONTHLY_PAYROLL',
  'SALARY_PAYMENTS',
  'SALARY_LEDGER',
  'ADVANCES',
  'SALARY_HISTORY',
]);

export class ReportingService {
  constructor(
    private readonly companyRepo: CompanyStructureRepository,
    private readonly employeeRepo: EmployeeRepository,
    private readonly attendanceRepo: AttendanceRepository,
    private readonly leaveRepo: LeaveRepository,
    private readonly payrollRepo: PayrollRepository,
    private readonly activityLogRepo: ActivityLogRepository,
    private readonly auditRecorder: AuditRecorder,
    private readonly clock: Clock,
  ) {}

  async getAdminAnalytics(
    ctx: OrgContext,
    query: AnalyticsQuery = {},
    prefetched?: {
      readonly pendingRegularizationsCount?: number;
      readonly recentActivity?: readonly {
        readonly id: string;
        readonly module: string;
        readonly action: string;
        readonly entityType: string;
        readonly entityId: string | null;
        readonly actorRole: string;
        readonly occurredAt: string;
      }[];
    },
  ): Promise<AdminAnalyticsDto> {
    authorizeAnyPermission(
      ctx,
      ['reports:employee:read', 'reports:payroll:read', 'attendance:read_all', 'payroll:read_all'],
      'Employees may not access organisation analytics.',
    );

    const canViewPayrollMetrics =
      hasPermission(ctx, 'reports:payroll:read') || hasPermission(ctx, 'payroll:read_all');
    const canViewAuditLogs = hasPermission(ctx, 'audit:read');

    const now = this.clock.now();
    const todayLocal = toLocalDateInTimezone(now, ctx.orgTimezone);
    const asOfDate = query.asOfDate ? asLocalDate(query.asOfDate) : todayLocal;
    const year = query.year ?? Number(asOfDate.slice(0, 4));
    const month = query.month ?? Number(asOfDate.slice(5, 7));

    const monthDates = enumerateMonthDates(year, month);
    const monthStart = monthDates[0]!;
    const monthEnd = monthDates[monthDates.length - 1]!;

    const [
      settings,
      departments,
      employeesPage,
      monthAttendancePage,
      regularizationsPage,
      leaveTypes,
      leaveRequestsPage,
      defaultPolicy,
      runsPage,
      payments,
      advancesPage,
      logsPage,
    ] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      this.companyRepo.listDepartments(ctx),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
      this.attendanceRepo.listRecords(
        ctx,
        { fromDate: monthStart, toDate: monthEnd },
        { page: 1, pageSize: 5000 },
      ),
      prefetched?.pendingRegularizationsCount !== undefined
        ? Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 500, totalPages: 1 })
        : this.attendanceRepo.listRegularizations(ctx, { status: 'PENDING' }, { page: 1, pageSize: 500 }),
      this.leaveRepo.listLeaveTypes(ctx),
      this.leaveRepo.listRequests(ctx, {}, { page: 1, pageSize: 1000 }),
      this.payrollRepo.findDefaultPolicy(ctx),
      canViewPayrollMetrics
        ? this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 36 })
        : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 36, totalPages: 1 }),
      canViewPayrollMetrics
        ? this.payrollRepo.listSalaryPayments(ctx, {})
        : Promise.resolve([]),
      canViewPayrollMetrics
        ? this.payrollRepo.listAdvances(ctx, {}, { page: 1, pageSize: 500 })
        : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 500, totalPages: 1 }),
      canViewAuditLogs && !prefetched?.recentActivity
        ? this.activityLogRepo.list(ctx, {}, { page: 1, pageSize: 10 })
        : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 10, totalPages: 1 }),
    ]);

    const organisationName = settings?.businessName ?? 'Bhawani Auto Parts';
    const currency = settings?.currency ?? ctx.orgCurrency ?? 'INR';
    const timezone = settings?.timezone ?? ctx.orgTimezone;

    const nonArchived = employeesPage.items.filter((e) => !e.archivedAt && e.status !== 'TERMINATED');
    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));
    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
    const workforceEligible = nonArchived.filter(
      (e) => e.status === 'ACTIVE' || e.status === 'ON_LEAVE',
    );
    const activeEmployees = nonArchived.filter((e) => e.status === 'ACTIVE').length;
    const invitedEmployees = nonArchived.filter((e) => e.status === 'INVITED').length;
    const suspendedEmployees = nonArchived.filter((e) => e.status === 'SUSPENDED').length;

    const leaveTypeMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const approvedLeaves = leaveRequestsPage.items.filter((lr) => lr.status === 'APPROVED');
    const pendingLeavesCount = leaveRequestsPage.items.filter((lr) => lr.status === 'PENDING').length;
    const paidLeaveRequestIds = new Set(
      approvedLeaves
        .filter((lr) => leaveTypeMap.get(lr.leaveTypeId)?.isPaid)
        .map((lr) => lr.id),
    );
    const leaveHalfDayRequestIds = new Set(
      approvedLeaves.filter((lr) => lr.halfDayPortion !== 'NONE').map((lr) => lr.id),
    );

    const eligibleIds = new Set(nonArchived.map((e) => e.id));
    const activeMonthAttendance = monthAttendancePage.items.filter((r) => eligibleIds.has(r.employeeId));

    const recordsOnAsOf = activeMonthAttendance.filter((r) => r.attendanceDate === asOfDate);
    const dailySnapshot = computeDailyAttendanceSnapshot({
      asOfDate,
      activeEmployees: workforceEligible,
      recordsForDate: recordsOnAsOf,
      approvedLeaves,
    });

    const totalPresentDaysThisMonth = computeTotalPresentDaysThisMonth(activeMonthAttendance);
    const monthlyAttendancePct = computeMonthlyAttendancePercentage(activeMonthAttendance);
    const attendanceTrends = buildAttendanceTrends(activeMonthAttendance);
    const employeeAttendanceSummary = buildEmployeeAttendanceOverview({
      employees: workforceEligible,
      records: activeMonthAttendance,
      deptMap,
      paidLeaveRequestIds,
      leaveHalfDayRequestIds,
      policy: defaultPolicy,
    });

    const activeRuns = runsPage.items.filter((r) => r.status !== 'VOIDED');
    const currentMonthRun =
      activeRuns.find((r) => r.year === year && r.month === month) ??
      [...activeRuns].sort((a, b) => b.year - a.year || b.month - a.month)[0] ??
      null;

    const monthlyPayrollExpenseMinor = currentMonthRun ? Number(currentMonthRun.totalGrossMinor) : 0;
    const totalPayableSalaryMinor = currentMonthRun ? Number(currentMonthRun.totalNetMinor) : 0;
    const monthlyPayrollStatus = currentMonthRun?.status ?? 'NOT_GENERATED';

    const paidByRun = new Map<string, bigint>();
    const paidByEntry = new Map<string, bigint>();
    const latestPayDateByEmp = new Map<string, string>();
    for (const p of payments) {
      if (p.status === 'PAID') {
        paidByRun.set(p.payrollRunId, (paidByRun.get(p.payrollRunId) ?? 0n) + p.amountMinor);
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
        const prev = latestPayDateByEmp.get(p.employeeId);
        if (!prev || p.paymentDate > prev) {
          latestPayDateByEmp.set(p.employeeId, p.paymentDate);
        }
      }
    }

    const totalPaidSalaryMinor = currentMonthRun
      ? Number(paidByRun.get(currentMonthRun.id) ?? 0n)
      : 0;

    const activeRunById = new Map<string, PayrollRun>(activeRuns.map((r) => [r.id, r]));
    const loadedEntries =
      canViewPayrollMetrics && activeRuns.length > 0
        ? await this.payrollRepo.listEntriesForRuns(
            ctx,
            activeRuns.map((r) => r.id),
          )
        : [];

    let pendingSalaryPaymentsMinor = 0n;
    let pendingSalaryPaymentsCount = 0;
    let accumulatedPayableSalaryMinor = 0n;
    let accumulatedPaidSalaryMinor = 0n;
    let accumulatedOutstandingSalaryMinor = 0n;

    const outByEmp = new Map<
      string,
      {
        finalizedMonthsCount: number;
        unpaidMonthsCount: number;
        totalPayable: bigint;
        totalPaid: bigint;
        totalOutstanding: bigint;
        oldestUnpaid: { year: number; month: number; period: string } | null;
        isOverdue: boolean;
      }
    >();

    for (const e of loadedEntries) {
      const parentRun = activeRunById.get(e.payrollRunId);
      if (!parentRun || !isPayrollEntryFinalized(e, parentRun)) continue;
      const entryPaid = paidByEntry.get(e.id) ?? 0n;
      const entryRemaining = e.netPayMinor > entryPaid ? e.netPayMinor - entryPaid : 0n;

      accumulatedPayableSalaryMinor += e.netPayMinor;
      accumulatedPaidSalaryMinor += entryPaid;
      accumulatedOutstandingSalaryMinor += entryRemaining;

      if (entryRemaining > 0n) {
        pendingSalaryPaymentsMinor += entryRemaining;
        pendingSalaryPaymentsCount++;
      }

      let agg = outByEmp.get(e.employeeId);
      if (!agg) {
        agg = {
          finalizedMonthsCount: 0,
          unpaidMonthsCount: 0,
          totalPayable: 0n,
          totalPaid: 0n,
          totalOutstanding: 0n,
          oldestUnpaid: null,
          isOverdue: false,
        };
        outByEmp.set(e.employeeId, agg);
      }
      agg.finalizedMonthsCount++;
      agg.totalPayable += e.netPayMinor;
      agg.totalPaid += entryPaid;
      agg.totalOutstanding += entryRemaining;
      if (entryRemaining > 0n) {
        agg.unpaidMonthsCount++;
        const period = formatYearMonth(parentRun.year, parentRun.month);
        if (
          !agg.oldestUnpaid ||
          compareYearMonth(parentRun.year, parentRun.month, agg.oldestUnpaid.year, agg.oldestUnpaid.month) < 0
        ) {
          agg.oldestUnpaid = { year: parentRun.year, month: parentRun.month, period };
        }
        if (compareYearMonth(parentRun.year, parentRun.month, year, month) < 0) {
          agg.isOverdue = true;
        }
      }
    }

    const employeeOutstandingSummary: EmployeeOutstandingSummaryRowDto[] = canViewPayrollMetrics
      ? Array.from(outByEmp.entries())
          .map(([empId, agg]) => {
            const emp = empMap.get(empId);
            const isOverdue = agg.isOverdue || (agg.unpaidMonthsCount >= 2 && agg.totalOutstanding > 0n);
            const overallStatus: EmployeeOutstandingSummaryRowDto['overallStatus'] =
              agg.finalizedMonthsCount === 0
                ? 'NO_FINALIZED_PAYROLL'
                : agg.totalOutstanding <= 0n
                  ? 'PAID'
                  : agg.totalPaid > 0n
                    ? 'PARTIAL'
                    : 'PENDING';
            return {
              employeeId: empId,
              employeeCode: emp?.employeeCode ?? empId.slice(0, 8),
              fullName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              finalizedMonthsCount: agg.finalizedMonthsCount,
              unpaidMonthsCount: agg.unpaidMonthsCount,
              totalPayableMinor: Number(agg.totalPayable),
              totalPaidMinor: Number(agg.totalPaid),
              totalOutstandingMinor: Number(agg.totalOutstanding),
              latestPaymentDate: latestPayDateByEmp.get(empId) ?? null,
              oldestUnpaidPeriod: agg.oldestUnpaid?.period ?? null,
              isOverdue,
              overallStatus,
            };
          })
          .sort(
            (a, b) =>
              b.totalOutstandingMinor - a.totalOutstandingMinor ||
              a.employeeCode.localeCompare(b.employeeCode),
          )
      : [];
    const overdueSalaryEmployeesCount = employeeOutstandingSummary.filter((r) => r.isOverdue).length;

    let employeePayableSummary: EmployeePayableSummaryRowDto[] = [];
    if (canViewPayrollMetrics) {
      if (currentMonthRun) {
        const currentEntries = loadedEntries.filter((e) => e.payrollRunId === currentMonthRun.id);
        employeePayableSummary = buildEmployeePayableSummary({
          entries: currentEntries,
          runStatus: currentMonthRun.status,
          empMap,
          paidByEntry,
        });
      } else if (workforceEligible.length > 0) {
        const pkgMap = await this.employeeRepo.listEffectiveSalaryPackagesMap(
          ctx,
          workforceEligible.map((e) => e.id),
          asOfDate,
        );
        const attByEmp = new Map(employeeAttendanceSummary.map((row) => [row.employeeId, row]));
        const roundingMode = defaultPolicy?.roundingMode ?? 'HALF_UP';
        employeePayableSummary = workforceEligible
          .slice()
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
          .map((emp) => {
            const pkg = pkgMap.get(emp.id);
            const monthlyMinor = pkg?.monthlyCtcMinor ?? 0n;
            const dailyMinor = roundScaledBigInt(monthlyMinor, BigInt(FIXED_DIVISOR_DAYS), roundingMode);
            const att = attByEmp.get(emp.id);
            const payableDays = att?.payableDays ?? 0;
            const attSalaryMinor = roundScaledBigInt(
              monthlyMinor * BigInt(Math.round(payableDays * 2)),
              60n,
              roundingMode,
            );
            return {
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              fullName: `${emp.firstName} ${emp.lastName}`.trim(),
              monthlySalaryMinor: Number(monthlyMinor),
              dailySalaryMinor: Number(dailyMinor),
              payableDays,
              attendanceSalaryMinor: Number(attSalaryMinor),
              bonusMinor: 0,
              advanceDeductedMinor: 0,
              otherDeductionsMinor: 0,
              netPayMinor: Number(attSalaryMinor),
              paidMinor: 0,
              remainingMinor: Number(attSalaryMinor),
              paymentStatus: 'NOT_GENERATED',
            };
          });
      }
    }

    const activeAdvancesOutstandingMinor = advancesPage.items
      .filter((a) => a.status !== 'DEDUCTED' && a.remainingBalanceMinor > 0n)
      .reduce((s, a) => s + a.remainingBalanceMinor, 0n);

    const deptCounts = new Map<string, number>();
    for (const emp of nonArchived) {
      const name = emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'Unassigned';
      deptCounts.set(name, (deptCounts.get(name) ?? 0) + 1);
    }

    return {
      organisationName,
      currency,
      timezone,
      year,
      month,
      asOfDate,
      canViewPayrollMetrics,
      kpis: {
        totalEmployees: nonArchived.length,
        activeEmployees,
        invitedEmployees,
        suspendedEmployees,
        presentCount: dailySnapshot.presentCount,
        halfDayCount: dailySnapshot.halfDayCount,
        absentCount: dailySnapshot.absentCount,
        onLeaveCount: dailySnapshot.onLeaveCount,
        totalPresentDaysThisMonth,
        monthlyAttendancePct,
        monthlyPayrollExpenseMinor: canViewPayrollMetrics ? monthlyPayrollExpenseMinor : null,
        totalPayableSalaryMinor: canViewPayrollMetrics ? totalPayableSalaryMinor : null,
        totalPaidSalaryMinor: canViewPayrollMetrics ? totalPaidSalaryMinor : null,
        monthlyPayrollStatus: canViewPayrollMetrics ? monthlyPayrollStatus : 'RESTRICTED',
        pendingSalaryPaymentsMinor: canViewPayrollMetrics ? Number(pendingSalaryPaymentsMinor) : null,
        pendingSalaryPaymentsCount: canViewPayrollMetrics ? pendingSalaryPaymentsCount : null,
        accumulatedPayableSalaryMinor: canViewPayrollMetrics
          ? Number(accumulatedPayableSalaryMinor)
          : null,
        accumulatedPaidSalaryMinor: canViewPayrollMetrics
          ? Number(accumulatedPaidSalaryMinor)
          : null,
        accumulatedOutstandingSalaryMinor: canViewPayrollMetrics
          ? Number(accumulatedOutstandingSalaryMinor)
          : null,
        overdueSalaryEmployeesCount: canViewPayrollMetrics ? overdueSalaryEmployeesCount : null,
        activeAdvancesOutstandingMinor: canViewPayrollMetrics
          ? Number(activeAdvancesOutstandingMinor)
          : null,
        pendingApprovalsCount:
          pendingLeavesCount +
          (prefetched?.pendingRegularizationsCount ?? regularizationsPage.items.length),
      },
      attendanceTrends,
      payrollTrends: canViewPayrollMetrics ? buildPayrollTrends(runsPage.items, payments) : [],
      employeeAttendanceSummary,
      employeePayableSummary,
      employeeOutstandingSummary,
      departmentHeadcounts: Array.from(deptCounts.entries())
        .map(([department, count]) => ({ department, count }))
        .sort((a, b) => b.count - a.count),
      recentActivity: prefetched?.recentActivity
        ? prefetched.recentActivity.map((item) => ({ ...item }))
        : logsPage.items.map((l) => ({
            id: l.id,
            module: l.module,
            action: l.action,
            entityType: l.entityType,
            entityId: l.entityId,
            actorRole: l.actorRole,
            occurredAt: l.occurredAt.toISOString(),
          })),
    };
  }

  private assertReportPermission(ctx: OrgContext, reportType: ReportType, requireExport = false): void {
    if (PAYROLL_REPORT_TYPES.has(reportType)) {
      authorizePermission(
        ctx,
        'reports:payroll:read',
        'Access to sensitive payroll & salary reports is restricted to Owner and Admin.',
      );
    } else {
      authorizeAnyPermission(
        ctx,
        ['reports:employee:read', 'reports:payroll:read'],
        'You do not have permission to view employee/attendance reports.',
      );
    }
    if (requireExport) {
      authorizePermission(ctx, 'reports:export', 'You do not have permission to export reports.');
    }
  }

  async runReport(
    ctx: OrgContext,
    reportType: ReportType,
    query: Partial<ReportQuery> = {},
  ): Promise<ReportTableResultDto> {
    this.assertReportPermission(ctx, reportType, false);

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const searchLower = query.search?.trim().toLowerCase() || '';

    const [settings, departments, employeesPage] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      this.companyRepo.listDepartments(ctx),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
    ]);

    const organisationName = settings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.';
    const currency = settings?.currency ?? ctx.orgCurrency ?? 'INR';
    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));
    const deptMap = new Map(departments.map((d) => [d.id, d.name]));

    let effectiveFrom = query.fromDate ? asLocalDate(query.fromDate) : undefined;
    let effectiveTo = query.toDate ? asLocalDate(query.toDate) : undefined;
    if (!effectiveFrom && !effectiveTo && query.year && query.month) {
      const bounds = enumerateMonthDates(query.year, query.month);
      effectiveFrom = bounds[0];
      effectiveTo = bounds[bounds.length - 1];
    }

    const matchesSearch = (emp: Employee | undefined, extraText: string[] = []): boolean => {
      if (!searchLower) return true;
      const fields = [
        emp?.employeeCode ?? '',
        emp ? `${emp.firstName} ${emp.lastName}` : '',
        emp?.workEmail ?? '',
        emp?.departmentId ? (deptMap.get(emp.departmentId) ?? '') : '',
        ...extraText,
      ];
      return fields.some((f) => f.toLowerCase().includes(searchLower));
    };

    const built = await this.buildReportDataset(ctx, reportType, {
      organisationName,
      currency,
      employees: employeesPage.items,
      empMap,
      deptMap,
      fromDate: effectiveFrom,
      toDate: effectiveTo,
      employeeId: query.employeeId,
      year: query.year,
      month: query.month,
      matchesSearch,
    });

    const totalItems = built.allRows.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const offset = (page - 1) * pageSize;
    const pagedRows = built.allRows.slice(offset, offset + pageSize);

    return {
      reportType,
      title: built.title,
      description: built.description,
      organisationName,
      currency,
      generatedAtUtc: this.clock.nowIso(),
      appliedFilters: {
        fromDate: effectiveFrom ?? null,
        toDate: effectiveTo ?? null,
        employeeId: query.employeeId ?? null,
        search: query.search?.trim() || null,
        year: query.year ?? null,
        month: query.month ?? null,
      },
      columns: built.columns,
      rows: pagedRows,
      summary: built.summary,
      chartTitle: built.chartTitle,
      chartPrimaryLabel: built.chartPrimaryLabel,
      chartSecondaryLabel: built.chartSecondaryLabel,
      chartSeries: built.chartSeries,
      page,
      pageSize,
      totalItems,
      totalPages,
    };
  }

  async exportReport(
    ctx: OrgContext,
    reportType: ReportType,
    format: ExportFormat,
    query: Partial<ReportQuery> = {},
  ): Promise<{
    readonly filename: string;
    readonly contentType: string;
    readonly bytes: Uint8Array;
    readonly rowCount: number;
  }> {
    this.assertReportPermission(ctx, reportType, true);

    const full = await this.runReport(ctx, reportType, {
      ...query,
      page: 1,
      pageSize: 10000,
    });

    const filterParts: string[] = [];
    if (full.appliedFilters.fromDate) filterParts.push(`From=${full.appliedFilters.fromDate}`);
    if (full.appliedFilters.toDate) filterParts.push(`To=${full.appliedFilters.toDate}`);
    if (full.appliedFilters.employeeId) filterParts.push(`Employee=${full.appliedFilters.employeeId}`);
    if (full.appliedFilters.search) filterParts.push(`Search="${full.appliedFilters.search}"`);
    if (full.appliedFilters.year && full.appliedFilters.month) {
      filterParts.push(
        `Period=${full.appliedFilters.year}-${String(full.appliedFilters.month).padStart(2, '0')}`,
      );
    }

    const exportPayload = {
      title: full.title,
      companyName: full.organisationName,
      generatedAtUtc: full.generatedAtUtc,
      filterSummary: filterParts.length > 0 ? filterParts.join(' · ') : 'Bhawani Auto Parts records',
      columns: full.columns,
      rows: full.rows.map((r) => r.cells),
      summaryPairs: full.summary,
    };

    const slug = reportType.toLowerCase().replace(/_/g, '-');
    const dateStamp = full.generatedAtUtc.slice(0, 10);

    await this.auditRecorder.record(ctx, {
      module: 'REPORTS',
      action: 'REPORT_EXPORTED',
      entityType: 'Report',
      entityId: null,
      afterJson: {
        reportType,
        format,
        rowCount: full.rows.length,
        filters: full.appliedFilters,
      },
    });

    if (format === 'csv') {
      return {
        filename: `${slug}-${dateStamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        bytes: serializeReportCsv(exportPayload),
        rowCount: full.rows.length,
      };
    }

    if (format === 'xlsx') {
      return {
        filename: `${slug}-${dateStamp}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes: generateReportXlsxBytes(exportPayload),
        rowCount: full.rows.length,
      };
    }

    return {
      filename: `${slug}-${dateStamp}.pdf`,
      contentType: 'application/pdf',
      bytes: generateReportPdfBytes(exportPayload),
      rowCount: full.rows.length,
    };
  }

  /**
   * Read-only integrity-checksummed JSON backup export restricted strictly to OWNER.
   * Excludes password hashes and token hashes. No destructive restore endpoint is exposed.
   */
  async exportOrganisationBackupSnapshot(ctx: OrgContext): Promise<{
    readonly filename: string;
    readonly bytes: Uint8Array;
    readonly checksumSha256: string;
  }> {
    authorizePermission(ctx, 'backup:export', 'Only the Owner may generate a system data backup snapshot.');

    const [
      settings,
      structure,
      holidaysData,
      employeesPage,
      attendancePage,
      leaveTypes,
      leaveRequestsPage,
      runsPage,
      payments,
      advancesPage,
      logsPage,
    ] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      Promise.all([
        this.companyRepo.listBranches(ctx),
        this.companyRepo.listDepartments(ctx),
        this.companyRepo.listDesignations(ctx),
      ]),
      this.companyRepo.listHolidaysInRange(ctx, asLocalDate('2020-01-01'), asLocalDate('2100-12-31')),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 10000 }),
      this.attendanceRepo.listRecords(ctx, {}, { page: 1, pageSize: 10000 }),
      this.leaveRepo.listLeaveTypes(ctx),
      this.leaveRepo.listRequests(ctx, {}, { page: 1, pageSize: 10000 }),
      this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 500 }),
      this.payrollRepo.listSalaryPayments(ctx, {}),
      this.payrollRepo.listAdvances(ctx, {}, { page: 1, pageSize: 2000 }),
      this.activityLogRepo.list(ctx, {}, { page: 1, pageSize: 5000 }),
    ]);

    const payload = {
      organisationSettings: settings,
      branches: structure[0],
      departments: structure[1],
      designations: structure[2],
      holidays: holidaysData,
      employees: employeesPage.items,
      attendanceRecords: attendancePage.items,
      leaveTypes,
      leaveRequests: leaveRequestsPage.items,
      payrollRuns: runsPage.items,
      salaryPayments: payments,
      advances: advancesPage.items,
      activityLogs: logsPage.items,
    };

    const serializeBigInt = (_key: string, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value;

    const payloadJson = JSON.stringify(payload, serializeBigInt);
    const checksumSha256 = createHash('sha256').update(payloadJson).digest('hex');
    const exportedAtUtc = this.clock.nowIso();

    const archive = {
      schemaVersion: 'bhawani-backup-v1',
      organisation: settings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.',
      exportedAtUtc,
      exportedByUserId: ctx.actorUserId,
      checksumSha256,
      counts: {
        employees: employeesPage.items.length,
        attendanceRecords: attendancePage.items.length,
        payrollRuns: runsPage.items.length,
        salaryPayments: payments.length,
        activityLogs: logsPage.items.length,
      },
      payload,
    };

    await this.auditRecorder.record(ctx, {
      module: 'REPORTS',
      action: 'ORGANISATION_BACKUP_EXPORTED',
      entityType: 'OrganisationSettings',
      entityId: settings?.id ?? null,
      afterJson: { checksumSha256, counts: archive.counts },
    });

    return {
      filename: `bhawani-auto-parts-backup-${exportedAtUtc.slice(0, 10)}.json`,
      bytes: new TextEncoder().encode(JSON.stringify(archive, serializeBigInt, 2)),
      checksumSha256,
    };
  }

  private async buildReportDataset(
    ctx: OrgContext,
    reportType: ReportType,
    args: {
      organisationName: string;
      currency: string;
      employees: readonly Employee[];
      empMap: ReadonlyMap<string, Employee>;
      deptMap: ReadonlyMap<string, string>;
      fromDate?: LocalDateString;
      toDate?: LocalDateString;
      employeeId?: string;
      year?: number;
      month?: number;
      matchesSearch: (emp: Employee | undefined, extra?: string[]) => boolean;
    },
  ): Promise<{
    title: string;
    description: string;
    columns: ReportColumnDto[];
    allRows: ReportRowDto[];
    summary: ReportSummaryMetricDto[];
    chartTitle: string;
    chartPrimaryLabel: string;
    chartSecondaryLabel?: string;
    chartSeries: ReportChartPointDto[];
  }> {
    const { empMap, deptMap, currency, fromDate, toDate, employeeId, matchesSearch } = args;

    switch (reportType) {
      case 'EMPLOYEE_DIRECTORY': {
        const [branches, designations] = await Promise.all([
          this.companyRepo.listBranches(ctx),
          this.companyRepo.listDesignations(ctx),
        ]);
        const branchMap = new Map(branches.map((b) => [b.id, b.name]));
        const desigMap = new Map(designations.map((d) => [d.id, d.title]));
        const canSeeSalary = hasPermission(ctx, 'employee:salary:read_all');
        const todayLocal = toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone);

        const targetEmployees = args.employees
          .filter((e) => (employeeId ? e.id === employeeId : true))
          .filter((e) => matchesSearch(e, [e.employmentType, e.status, branchMap.get(e.branchId) ?? '']))
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

        const pkgMap = canSeeSalary
          ? await this.employeeRepo.listEffectiveSalaryPackagesMap(
              ctx,
              targetEmployees.map((e) => e.id),
              todayLocal,
            )
          : new Map();

        const allRows: ReportRowDto[] = [];
        const byStatus = new Map<string, number>();

        for (const emp of targetEmployees) {
          byStatus.set(emp.status, (byStatus.get(emp.status) ?? 0) + 1);
          const pkg = canSeeSalary ? pkgMap.get(emp.id) ?? null : null;
          allRows.push({
            id: emp.id,
            cells: {
              employeeCode: emp.employeeCode,
              fullName: `${emp.firstName} ${emp.lastName}`.trim(),
              workEmail: emp.workEmail,
              phone: emp.phone ?? '—',
              branch: branchMap.get(emp.branchId) ?? 'HQ',
              department: emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
              designation: emp.designationId ? (desigMap.get(emp.designationId) ?? 'Staff') : 'Staff',
              employmentType: emp.employmentType,
              joiningDate: emp.joiningDate,
              status: emp.status,
              exitType: emp.exitType ?? '—',
              ...(canSeeSalary
                ? { monthlyCtcMajor: pkg ? majorNumber(pkg.monthlyCtcMinor) : 0 }
                : {}),
            },
          });
        }

        const columns: ReportColumnDto[] = [
          { key: 'employeeCode', label: 'Emp ID' },
          { key: 'fullName', label: 'Employee Name' },
          { key: 'workEmail', label: 'Work Email' },
          { key: 'phone', label: 'Phone' },
          { key: 'branch', label: 'Branch' },
          { key: 'department', label: 'Department' },
          { key: 'designation', label: 'Designation' },
          { key: 'employmentType', label: 'Type' },
          { key: 'joiningDate', label: 'Joining Date' },
          { key: 'status', label: 'Status' },
          { key: 'exitType', label: 'Separation' },
        ];
        if (canSeeSalary) {
          columns.push({ key: 'monthlyCtcMajor', label: `Monthly CTC (${currency})`, align: 'right' });
        }

        return {
          title: 'Employee Master Directory Export',
          description: 'Complete Bhawani Auto Parts workforce roster with branch, department & employment status.',
          columns,
          allRows,
          summary: [
            { label: 'Total Records', value: String(allRows.length) },
            { label: 'Active Staff', value: String(byStatus.get('ACTIVE') ?? 0) },
            { label: 'Archived / Exited', value: String(byStatus.get('TERMINATED') ?? 0) },
          ],
          chartTitle: 'Headcount by Employment Status',
          chartPrimaryLabel: 'Employees',
          chartSeries: Array.from(byStatus.entries()).map(([label, primary]) => ({
            label,
            primary,
          })),
        };
      }

      case 'DAILY_MONTHLY_ATTENDANCE': {
        const attPage = await this.attendanceRepo.listRecords(
          ctx,
          { employeeId, fromDate, toDate },
          { page: 1, pageSize: 5000 },
        );

        const filtered = attPage.items
          .filter((r) => matchesSearch(empMap.get(r.employeeId), [r.attendanceDate, r.status, r.source ?? '']))
          .sort((a, b) =>
            a.attendanceDate !== b.attendanceDate
              ? b.attendanceDate.localeCompare(a.attendanceDate)
              : (empMap.get(a.employeeId)?.employeeCode ?? '').localeCompare(
                  empMap.get(b.employeeId)?.employeeCode ?? '',
                ),
          );

        const fmtTime = (dt: Date | null): string => {
          if (!dt) return '—';
          return new Intl.DateTimeFormat('en-IN', {
            timeZone: ctx.orgTimezone,
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).format(dt);
        };

        const dailyMap = new Map<string, { presentOrHalf: number; absentOrLeave: number }>();
        let totalPayableHalf = 0;

        const allRows: ReportRowDto[] = filtered.map((r) => {
          const emp = empMap.get(r.employeeId);
          if (r.status === 'PRESENT') totalPayableHalf += 2;
          else if (r.status === 'HALF_DAY') totalPayableHalf += 1;

          const bucket = dailyMap.get(r.attendanceDate) ?? { presentOrHalf: 0, absentOrLeave: 0 };
          if (r.status === 'PRESENT' || r.status === 'HALF_DAY') {
            bucket.presentOrHalf += 1;
          } else if (r.status === 'ABSENT' || r.status === 'LEAVE') {
            bucket.absentOrLeave += 1;
          }
          dailyMap.set(r.attendanceDate, bucket);

          return {
            id: r.id,
            cells: {
              attendanceDate: r.attendanceDate,
              employeeCode: emp?.employeeCode ?? r.employeeId.slice(0, 8),
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              department: emp?.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
              status: r.status,
              checkInTime: fmtTime(r.firstCheckInUtc),
              checkOutTime: fmtTime(r.lastCheckOutUtc),
              isRegularized: r.isRegularized ? 'Corrected' : 'No',
              source: r.source ?? 'WEB',
            },
          };
        });

        return {
          title: 'Daily & Monthly Attendance Report',
          description: 'Day-by-day employee calendar attendance logs evaluated in Asia/Kolkata.',
          columns: [
            { key: 'attendanceDate', label: 'Date' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'status', label: 'Status' },
            { key: 'checkInTime', label: 'Check-In' },
            { key: 'checkOutTime', label: 'Check-Out' },
            { key: 'isRegularized', label: 'Adjusted' },
            { key: 'source', label: 'Source' },
          ],
          allRows,
          summary: [
            { label: 'Total Logs', value: String(filtered.length) },
            { label: 'Attendance %', value: `${computeMonthlyAttendancePercentage(filtered)}%` },
            { label: 'Present + Half (Days)', value: `${totalPayableHalf / 2}d` },
          ],
          chartTitle: 'Daily Attendance Trend',
          chartPrimaryLabel: 'Present / Half Day',
          chartSecondaryLabel: 'Absent / Leave',
          chartSeries: Array.from(dailyMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, val]) => ({
              label: date.slice(5),
              primary: val.presentOrHalf,
              secondary: val.absentOrLeave,
            })),
        };
      }

      case 'EMPLOYEE_ATTENDANCE': {
        const [attPage, leaveTypes, leaveRequestsPage, defaultPolicy] = await Promise.all([
          this.attendanceRepo.listRecords(
            ctx,
            { employeeId, fromDate, toDate },
            { page: 1, pageSize: 5000 },
          ),
          this.leaveRepo.listLeaveTypes(ctx),
          this.leaveRepo.listRequests(ctx, { employeeId, status: 'APPROVED' }, { page: 1, pageSize: 1000 }),
          this.payrollRepo.findDefaultPolicy(ctx),
        ]);

        const ltMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
        const paidLeaveIds = new Set(
          leaveRequestsPage.items.filter((lr) => ltMap.get(lr.leaveTypeId)?.isPaid).map((lr) => lr.id),
        );
        const halfLeaveIds = new Set(
          leaveRequestsPage.items.filter((lr) => lr.halfDayPortion !== 'NONE').map((lr) => lr.id),
        );

        const targetEmployees = args.employees.filter((e) => {
          if (employeeId && e.id !== employeeId) return false;
          if (e.archivedAt || e.status === 'TERMINATED') return false;
          return matchesSearch(e);
        });

        const overview = buildEmployeeAttendanceOverview({
          employees: targetEmployees,
          records: attPage.items,
          deptMap,
          paidLeaveRequestIds: paidLeaveIds,
          leaveHalfDayRequestIds: halfLeaveIds,
          policy: defaultPolicy,
        });

        const allRows: ReportRowDto[] = overview.map((row) => ({
          id: row.employeeId,
          cells: {
            employeeCode: row.employeeCode,
            employeeName: row.fullName,
            department: row.departmentName,
            presentDays: row.presentDays,
            halfDays: row.halfDays,
            absentDays: row.absentDays,
            leaveDays: row.leaveDays,
            holidayDays: row.holidayDays,
            payableDays: row.payableDays,
            attendancePct: row.attendancePct,
          },
        }));

        return {
          title: 'Employee-Wise Attendance Summary',
          description: 'Aggregated day-wise attendance counts, payable days, and attendance rate per employee.',
          columns: [
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'presentDays', label: 'Present', align: 'right' },
            { key: 'halfDays', label: 'Half Day', align: 'right' },
            { key: 'absentDays', label: 'Absent', align: 'right' },
            { key: 'leaveDays', label: 'Leave', align: 'right' },
            { key: 'holidayDays', label: 'Holiday', align: 'right' },
            { key: 'payableDays', label: 'Payable Days', align: 'right' },
            { key: 'attendancePct', label: 'Att. %', align: 'right' },
          ],
          allRows,
          summary: [
            { label: 'Employees', value: String(allRows.length) },
            {
              label: 'Avg Attendance %',
              value: `${
                allRows.length > 0
                  ? Math.round(
                      (allRows.reduce((s, r) => s + Number(r.cells.attendancePct ?? 0), 0) /
                        allRows.length) *
                        10,
                    ) / 10
                  : 0
              }%`,
            },
            {
              label: 'Total Payable Days',
              value: `${Math.round(allRows.reduce((s, r) => s + Number(r.cells.payableDays ?? 0), 0) * 10) / 10}d`,
            },
          ],
          chartTitle: 'Payable Days & Attendance % by Employee',
          chartPrimaryLabel: 'Payable Days',
          chartSecondaryLabel: 'Attendance %',
          chartSeries: allRows.slice(0, 12).map((r) => ({
            label: String(r.cells.employeeCode),
            primary: Number(r.cells.payableDays ?? 0),
            secondary: Number(r.cells.attendancePct ?? 0),
          })),
        };
      }

      case 'MONTHLY_PAYROLL': {
        const [runsPage, payments] = await Promise.all([
          this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 50 }),
          this.payrollRepo.listSalaryPayments(ctx, { employeeId }),
        ]);

        const matchingRuns = runsPage.items
          .filter((r) => r.status !== 'VOIDED')
          .filter((r) => (args.year ? r.year === args.year : true))
          .filter((r) => (args.month ? r.month === args.month : true))
          .filter((r) => (!fromDate || r.periodEnd >= fromDate))
          .filter((r) => (!toDate || r.periodStart <= toDate))
          .sort((a, b) => b.year - a.year || b.month - a.month);

        const allLoadedEntries =
          matchingRuns.length > 0
            ? await this.payrollRepo.listEntriesForRuns(
                ctx,
                matchingRuns.map((r) => r.id),
              )
            : [];

        const entriesByRun = new Map<string, typeof allLoadedEntries[number][]>();
        for (const e of allLoadedEntries) {
          const list = entriesByRun.get(e.payrollRunId) ?? [];
          list.push(e);
          entriesByRun.set(e.payrollRunId, list);
        }

        const paidByEntry = new Map<string, bigint>();
        for (const p of payments) {
          if (p.status === 'PAID') {
            paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
          }
        }

        const allRows: ReportRowDto[] = [];
        let sumGross = 0n;
        let sumDed = 0n;
        let sumNet = 0n;
        let sumPaid = 0n;
        const periodTotals = new Map<string, { gross: number; net: number }>();

        for (const run of matchingRuns) {
          const entries = entriesByRun.get(run.id) ?? [];
          const isFinalized = run.status === 'FINALIZED' || run.status === 'PAID';
          const periodLabel = `${run.year}-${String(run.month).padStart(2, '0')}`;

          for (const e of entries) {
            if (employeeId && e.employeeId !== employeeId) continue;
            const emp = empMap.get(e.employeeId);
            if (!matchesSearch(emp, [periodLabel, run.status])) continue;

            const paidMinor = paidByEntry.get(e.id) ?? 0n;
            const remainingMinor = e.netPayMinor > paidMinor ? e.netPayMinor - paidMinor : 0n;
            const settlement = derivePaymentSettlementStatus(e.netPayMinor, paidMinor, isFinalized);

            sumGross += e.grossEarningsMinor;
            sumDed += e.totalDeductionsMinor;
            sumNet += e.netPayMinor;
            sumPaid += paidMinor;

            const agg = periodTotals.get(periodLabel) ?? { gross: 0, net: 0 };
            agg.gross += majorNumber(e.grossEarningsMinor);
            agg.net += majorNumber(e.netPayMinor);
            periodTotals.set(periodLabel, agg);

            allRows.push({
              id: e.id,
              cells: {
                period: periodLabel,
                runStatus: run.status,
                employeeCode: emp?.employeeCode ?? e.employeeId.slice(0, 8),
                employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
                monthlySalaryMajor: majorNumber(e.monthlySalaryMinor),
                dailySalaryMajor: majorNumber(e.dailySalaryMinor),
                presentDays: e.presentDays,
                halfDays: e.halfDays,
                absentDays: e.absentDays,
                paidLeaveDays: e.paidLeaveDaysHalf / 2,
                unpaidLeaveDays: e.unpaidLeaveDaysHalf / 2,
                payableDays: e.payableDaysHalf / 2,
                attendanceSalaryMajor: majorNumber(e.attendanceSalaryMinor),
                bonusMajor: majorNumber(e.bonusMinor),
                advanceMajor: majorNumber(e.advanceDeductedMinor),
                otherDeductionsMajor: majorNumber(e.otherDeductionsMinor),
                netMajor: majorNumber(e.netPayMinor),
                paidMajor: majorNumber(paidMinor),
                remainingMajor: majorNumber(remainingMinor),
                settlementStatus: settlement,
              },
            });
          }
        }

        return {
          title: 'Monthly Payroll Report (Fixed 30-Day Basis)',
          description: 'Day-wise attendance payroll calculations using Monthly Fixed Salary / 30.',
          columns: [
            { key: 'period', label: 'Period' },
            { key: 'runStatus', label: 'Run State' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'monthlySalaryMajor', label: `Monthly (${currency})`, align: 'right' },
            { key: 'dailySalaryMajor', label: 'Daily (/30)', align: 'right' },
            { key: 'presentDays', label: 'Present', align: 'right' },
            { key: 'halfDays', label: 'Half', align: 'right' },
            { key: 'absentDays', label: 'Absent', align: 'right' },
            { key: 'paidLeaveDays', label: 'Paid L.', align: 'right' },
            { key: 'unpaidLeaveDays', label: 'Unpaid L.', align: 'right' },
            { key: 'payableDays', label: 'Pay Days', align: 'right' },
            { key: 'attendanceSalaryMajor', label: 'Att. Salary', align: 'right' },
            { key: 'bonusMajor', label: 'Bonus', align: 'right' },
            { key: 'advanceMajor', label: 'Advance Ded.', align: 'right' },
            { key: 'otherDeductionsMajor', label: 'Other Ded.', align: 'right' },
            { key: 'netMajor', label: 'Net Payable', align: 'right' },
            { key: 'paidMajor', label: 'Paid', align: 'right' },
            { key: 'remainingMajor', label: 'Remaining', align: 'right' },
            { key: 'settlementStatus', label: 'Payout' },
          ],
          allRows,
          summary: [
            { label: 'Entries', value: String(allRows.length) },
            { label: 'Total Gross', value: formatMoney(sumGross, currency) },
            { label: 'Total Deductions', value: formatMoney(sumDed, currency) },
            { label: 'Total Net Payable', value: formatMoney(sumNet, currency) },
            { label: 'Total Paid', value: formatMoney(sumPaid, currency) },
          ],
          chartTitle: 'Payroll Expense by Period',
          chartPrimaryLabel: 'Gross Earnings',
          chartSecondaryLabel: 'Net Payable',
          chartSeries: Array.from(periodTotals.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([label, v]) => ({
              label,
              primary: Math.round(v.gross * 100) / 100,
              secondary: Math.round(v.net * 100) / 100,
            })),
        };
      }

      case 'SALARY_PAYMENTS': {
        const [payments, runsPage] = await Promise.all([
          this.payrollRepo.listSalaryPayments(ctx, { employeeId }),
          this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 200 }),
        ]);
        const runMap = new Map(runsPage.items.map((r) => [r.id, r]));

        const filtered = payments.filter((p) => {
          const paidDate = p.paymentDate;
          if (fromDate && paidDate < fromDate) return false;
          if (toDate && paidDate > toDate) return false;
          const run = runMap.get(p.payrollRunId);
          if (args.year && run && run.year !== args.year) return false;
          if (args.month && run && run.month !== args.month) return false;
          const emp = empMap.get(p.employeeId);
          return matchesSearch(emp, [
            p.referenceNumber ?? '',
            p.remarks ?? '',
            p.paymentMethod,
            p.status,
          ]);
        });

        let totalPaidMinor = 0n;
        const byMethod = new Map<string, number>();

        const allRows: ReportRowDto[] = filtered.map((p) => {
          const emp = empMap.get(p.employeeId);
          const run = runMap.get(p.payrollRunId);
          const period = run ? `${run.year}-${String(run.month).padStart(2, '0')}` : '-';
          const paidDate = p.paymentDate;
          if (p.status === 'PAID') {
            totalPaidMinor += p.amountMinor;
            byMethod.set(p.paymentMethod, (byMethod.get(p.paymentMethod) ?? 0) + majorNumber(p.amountMinor));
          }
          return {
            id: p.id,
            cells: {
              paidDate,
              period,
              employeeCode: emp?.employeeCode ?? p.employeeId.slice(0, 8),
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              paymentMethod: p.paymentMethod,
              referenceNumber: p.referenceNumber ?? '—',
              remarks: p.remarks ?? '—',
              amountMajor: majorNumber(p.amountMinor),
              currency: p.currency,
              status: p.status,
            },
          };
        });

        return {
          title: 'Salary Payments Report',
          description: 'Disbursed partial and full salary payouts with payment dates, methods, and remarks.',
          columns: [
            { key: 'paidDate', label: 'Payment Date' },
            { key: 'period', label: 'Payroll Month' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'paymentMethod', label: 'Method' },
            { key: 'referenceNumber', label: 'Reference #' },
            { key: 'remarks', label: 'Remarks' },
            { key: 'amountMajor', label: `Amount (${currency})`, align: 'right' },
            { key: 'status', label: 'Status' },
          ],
          allRows,
          summary: [
            { label: 'Payments', value: String(filtered.length) },
            { label: 'Total Paid', value: formatMoney(totalPaidMinor, currency) },
          ],
          chartTitle: 'Disbursements by Payment Method',
          chartPrimaryLabel: `Paid (${currency})`,
          chartSeries: Array.from(byMethod.entries()).map(([label, primary]) => ({
            label,
            primary: Math.round(primary * 100) / 100,
          })),
        };
      }

      case 'SALARY_LEDGER': {
        const [runsPage, payments] = await Promise.all([
          this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 300 }),
          this.payrollRepo.listSalaryPayments(ctx, { employeeId }),
        ]);

        const matchingRuns = runsPage.items
          .filter((r) => r.status !== 'VOIDED')
          .filter((r) => {
            if (args.year && r.year !== args.year) return false;
            if (args.month && r.month !== args.month) return false;
            if (fromDate && r.periodEnd < fromDate) return false;
            if (toDate && r.periodStart > toDate) return false;
            return true;
          });

        const runsMap = new Map(matchingRuns.map((r) => [r.id, r]));
        const entries =
          matchingRuns.length > 0
            ? await this.payrollRepo.listEntriesForRuns(
                ctx,
                matchingRuns.map((r) => r.id),
              )
            : [];

        const paidByEntry = new Map<string, bigint>();
        const latestPaymentDateByEntry = new Map<string, string>();
        for (const p of payments) {
          if (p.status === 'PAID') {
            paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
            const prev = latestPaymentDateByEntry.get(p.payrollEntryId);
            if (!prev || p.paymentDate > prev) {
              latestPaymentDateByEntry.set(p.payrollEntryId, p.paymentDate);
            }
          }
        }

        const filteredEntries = entries
          .filter((e) => {
            const run = runsMap.get(e.payrollRunId);
            if (!run || !isPayrollEntryFinalized(e, run)) return false;
            if (employeeId && e.employeeId !== employeeId) return false;
            const emp = empMap.get(e.employeeId);
            const period = formatYearMonth(run.year, run.month);
            const paid = paidByEntry.get(e.id) ?? 0n;
            const status = derivePaymentSettlementStatus(e.netPayMinor, paid, true);
            return matchesSearch(emp, [period, status]);
          })
          .sort((a, b) => {
            const ra = runsMap.get(a.payrollRunId)!;
            const rb = runsMap.get(b.payrollRunId)!;
            const ea = empMap.get(a.employeeId)?.employeeCode ?? '';
            const eb = empMap.get(b.employeeId)?.employeeCode ?? '';
            return (
              ea.localeCompare(eb) ||
              compareYearMonth(ra.year, ra.month, rb.year, rb.month)
            );
          });

        let sumPayable = 0n;
        let sumPaid = 0n;
        let sumOutstanding = 0n;
        const chartByEmp = new Map<string, { paid: number; remaining: number }>();

        const allRows: ReportRowDto[] = filteredEntries.map((e) => {
          const run = runsMap.get(e.payrollRunId)!;
          const emp = empMap.get(e.employeeId);
          const period = formatYearMonth(run.year, run.month);
          const paid = paidByEntry.get(e.id) ?? 0n;
          const remaining = e.netPayMinor > paid ? e.netPayMinor - paid : 0n;
          const paymentStatus = derivePaymentSettlementStatus(e.netPayMinor, paid, true);

          sumPayable += e.netPayMinor;
          sumPaid += paid;
          sumOutstanding += remaining;

          const code = emp?.employeeCode ?? e.employeeId.slice(0, 8);
          const chartAgg = chartByEmp.get(code) ?? { paid: 0, remaining: 0 };
          chartAgg.paid += majorNumber(paid);
          chartAgg.remaining += majorNumber(remaining);
          chartByEmp.set(code, chartAgg);

          return {
            id: e.id,
            cells: {
              employeeCode: code,
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              period,
              monthlySalaryMajor: majorNumber(e.monthlySalaryMinor),
              dailySalaryMajor: majorNumber(e.dailySalaryMinor),
              payableDays: e.payableDaysHalf / 2,
              attendanceSalaryMajor: majorNumber(e.attendanceSalaryMinor),
              bonusMajor: majorNumber(e.bonusMinor),
              advanceDeductedMajor: majorNumber(e.advanceDeductedMinor),
              otherDeductionsMajor: majorNumber(e.otherDeductionsMinor),
              netPayMajor: majorNumber(e.netPayMinor),
              paidMajor: majorNumber(paid),
              remainingMajor: majorNumber(remaining),
              paymentStatus,
              latestPaymentDate: latestPaymentDateByEntry.get(e.id) ?? '—',
            },
          };
        });

        return {
          title: 'Consolidated Month-Wise Salary Ledger Report',
          description:
            'Employee-by-month finalized salary payable, disbursed payments, remaining balances, and settlement statuses.',
          columns: [
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'period', label: 'Month' },
            { key: 'monthlySalaryMajor', label: `Monthly (${currency})`, align: 'right' },
            { key: 'payableDays', label: 'Pay Days', align: 'right' },
            { key: 'attendanceSalaryMajor', label: 'Att. Salary', align: 'right' },
            { key: 'bonusMajor', label: 'Bonus', align: 'right' },
            { key: 'advanceDeductedMajor', label: 'Advance Ded.', align: 'right' },
            { key: 'otherDeductionsMajor', label: 'Other Ded.', align: 'right' },
            { key: 'netPayMajor', label: 'Net Salary', align: 'right' },
            { key: 'paidMajor', label: 'Paid', align: 'right' },
            { key: 'remainingMajor', label: 'Remaining', align: 'right' },
            { key: 'paymentStatus', label: 'Status' },
            { key: 'latestPaymentDate', label: 'Last Payment' },
          ],
          allRows,
          summary: [
            { label: 'Month Records', value: String(allRows.length) },
            { label: 'Total Salary Payable', value: formatMoney(sumPayable, currency) },
            { label: 'Total Amount Paid', value: formatMoney(sumPaid, currency) },
            { label: 'Total Outstanding', value: formatMoney(sumOutstanding, currency) },
          ],
          chartTitle: 'Outstanding vs Paid Salary by Employee',
          chartPrimaryLabel: `Remaining (${currency})`,
          chartSecondaryLabel: `Paid (${currency})`,
          chartSeries: Array.from(chartByEmp.entries())
            .slice(0, 12)
            .map(([label, v]) => ({
              label,
              primary: Math.round(v.remaining * 100) / 100,
              secondary: Math.round(v.paid * 100) / 100,
            })),
        };
      }

      case 'ADVANCES': {
        const advPage = await this.payrollRepo.listAdvances(ctx, { employeeId }, { page: 1, pageSize: 500 });
        const filtered = advPage.items.filter((a) => {
          if (fromDate && a.advanceDate < fromDate) return false;
          if (toDate && a.advanceDate > toDate) return false;
          const emp = empMap.get(a.employeeId);
          const applicablePeriod = `${a.applicableYear}-${String(a.applicableMonth).padStart(2, '0')}`;
          return matchesSearch(emp, [
            a.remarks ?? '',
            a.referenceNumber ?? '',
            a.paymentMethod,
            a.status,
            applicablePeriod,
          ]);
        });

        let totalPrincipal = 0n;
        let totalRemaining = 0n;

        const allRows: ReportRowDto[] = filtered.map((a) => {
          const emp = empMap.get(a.employeeId);
          const recovered = a.principalAmountMinor - a.remainingBalanceMinor;
          totalPrincipal += a.principalAmountMinor;
          totalRemaining += a.remainingBalanceMinor;
          const applicablePeriod = `${a.applicableYear}-${String(a.applicableMonth).padStart(2, '0')}`;

          return {
            id: a.id,
            cells: {
              advanceDate: a.advanceDate,
              employeeCode: emp?.employeeCode ?? a.employeeId.slice(0, 8),
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              principalMajor: majorNumber(a.principalAmountMinor),
              paymentMethod: a.paymentMethod,
              applicablePeriod,
              recoveredMajor: majorNumber(recovered > 0n ? recovered : 0n),
              remainingMajor: majorNumber(a.remainingBalanceMinor),
              status: a.status,
              referenceNumber: a.referenceNumber ?? '—',
              remarks: a.remarks ?? '—',
            },
          };
        });

        return {
          title: 'Employee Salary Advances Report',
          description:
            'Month-wise full salary advances, payment methods, full/partial deductions, and remaining outstanding balances.',
          columns: [
            { key: 'advanceDate', label: 'Advance Date' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'principalMajor', label: 'Advance Amount', align: 'right' },
            { key: 'paymentMethod', label: 'Method' },
            { key: 'applicablePeriod', label: 'Payroll Month' },
            { key: 'recoveredMajor', label: 'Recovered', align: 'right' },
            { key: 'remainingMajor', label: 'Remaining', align: 'right' },
            { key: 'status', label: 'Status' },
            { key: 'referenceNumber', label: 'Ref #' },
          ],
          allRows,
          summary: [
            { label: 'Advances', value: String(filtered.length) },
            { label: 'Total Issued', value: formatMoney(totalPrincipal, currency) },
            { label: 'Total Outstanding', value: formatMoney(totalRemaining, currency) },
          ],
          chartTitle: 'Recovered vs Remaining Advance Balances',
          chartPrimaryLabel: 'Remaining',
          chartSecondaryLabel: 'Recovered',
          chartSeries: allRows.slice(0, 12).map((r) => ({
            label: String(r.cells.employeeCode),
            primary: Number(r.cells.remainingMajor ?? 0),
            secondary: Number(r.cells.recoveredMajor ?? 0),
          })),
        };
      }

      case 'LEAVE_SUMMARY': {
        const leaveYear =
          args.year ?? Number(toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone).slice(0, 4));
        const [leaveTypes, balances, requestsPage] = await Promise.all([
          this.leaveRepo.listLeaveTypes(ctx),
          this.leaveRepo.listBalances(ctx, { employeeId, leaveYear }),
          this.leaveRepo.listRequests(ctx, { employeeId }, { page: 1, pageSize: 1000 }),
        ]);

        const ltMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
        const balByKey = new Map(balances.map((b) => [`${b.employeeId}:${b.leaveTypeId}`, b]));

        const reqsFiltered = requestsPage.items.filter((lr) => {
          if (fromDate && lr.endDate < fromDate) return false;
          if (toDate && lr.startDate > toDate) return false;
          return true;
        });

        const approvedCountByEmpType = new Map<string, number>();
        for (const lr of reqsFiltered) {
          if (lr.status === 'APPROVED') {
            const key = `${lr.employeeId}:${lr.leaveTypeId}`;
            approvedCountByEmpType.set(key, (approvedCountByEmpType.get(key) ?? 0) + lr.totalHalfDays);
          }
        }

        const targetEmployees = args.employees.filter((e) => {
          if (employeeId && e.id !== employeeId) return false;
          if (e.archivedAt || e.status === 'TERMINATED') return false;
          return matchesSearch(e);
        });

        const allRows: ReportRowDto[] = [];
        const usedByType = new Map<string, number>();

        for (const emp of targetEmployees) {
          for (const lt of leaveTypes) {
            if (!lt.isActive) continue;
            const b = balByKey.get(`${emp.id}:${lt.id}`);
            const allocatedHalf = b?.allocatedHalfDays ?? lt.annualQuotaHalfDays;
            const carriedHalf = b?.carriedForwardHalfDays ?? 0;
            const usedHalf = b?.usedHalfDays ?? 0;
            const pendingHalf = b?.pendingHalfDays ?? 0;
            const availHalf = b
              ? computeAvailableHalfDays(b)
              : allocatedHalf + carriedHalf - usedHalf - pendingHalf;

            usedByType.set(lt.code, (usedByType.get(lt.code) ?? 0) + usedHalf / 2);

            allRows.push({
              id: `${emp.id}-${lt.id}`,
              cells: {
                employeeCode: emp.employeeCode,
                employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
                leaveTypeCode: lt.code,
                leaveTypeName: lt.name,
                isPaid: lt.isPaid ? 'Paid' : 'Unpaid (LOP)',
                leaveYear,
                allocatedDays: (allocatedHalf + carriedHalf) / 2,
                usedDays: usedHalf / 2,
                pendingDays: pendingHalf / 2,
                availableDays: availHalf / 2,
                periodApprovedDays: (approvedCountByEmpType.get(`${emp.id}:${lt.id}`) ?? 0) / 2,
              },
            });
          }
        }

        return {
          title: 'Leave Summary & Balances Report',
          description: 'Employee-wise paid & unpaid leave quotas, used, pending, and available balances.',
          columns: [
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'leaveTypeCode', label: 'Code' },
            { key: 'leaveTypeName', label: 'Leave Type' },
            { key: 'isPaid', label: 'Category' },
            { key: 'allocatedDays', label: 'Allocated (d)', align: 'right' },
            { key: 'usedDays', label: 'Used (d)', align: 'right' },
            { key: 'pendingDays', label: 'Pending (d)', align: 'right' },
            { key: 'availableDays', label: 'Available (d)', align: 'right' },
          ],
          allRows,
          summary: [
            { label: 'Rows', value: String(allRows.length) },
            {
              label: 'Total Used Days',
              value: `${allRows.reduce((s, r) => s + Number(r.cells.usedDays ?? 0), 0)}d`,
            },
            {
              label: 'Pending Requests',
              value: String(reqsFiltered.filter((r) => r.status === 'PENDING').length),
            },
          ],
          chartTitle: 'Leave Utilization by Leave Type (Days)',
          chartPrimaryLabel: 'Used Days',
          chartSeries: Array.from(usedByType.entries()).map(([code, primary]) => ({
            label: ltMap.get(code)?.name ?? code,
            primary,
          })),
        };
      }

      case 'SALARY_HISTORY': {
        const sortedTargets = args.employees
          .filter((e) => {
            if (employeeId && e.id !== employeeId) return false;
            return matchesSearch(e);
          })
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

        const [components, allPackagesList] = await Promise.all([
          this.payrollRepo.listSalaryComponents(ctx),
          Promise.all(sortedTargets.map((emp) => this.employeeRepo.listSalaryPackages(ctx, emp.id))),
        ]);
        const compMap = new Map(components.map((c) => [c.id, c.code]));

        const allRows: ReportRowDto[] = [];
        const latestCtcByEmp: ReportChartPointDto[] = [];

        sortedTargets.forEach((emp, idx) => {
          const packages = allPackagesList[idx] ?? [];
          const filteredPkgs = packages.filter((pkg) => {
            if (fromDate && pkg.effectiveTo && pkg.effectiveTo < fromDate) return false;
            if (toDate && pkg.effectiveFrom > toDate) return false;
            return true;
          });
          if (filteredPkgs[0]) {
            latestCtcByEmp.push({
              label: emp.employeeCode,
              primary: majorNumber(filteredPkgs[0].monthlyCtcMinor),
            });
          }

          for (const pkg of filteredPkgs) {
            const compSummary =
              pkg.items.length > 0
                ? pkg.items
                    .map((i) => {
                      const code = compMap.get(i.componentId) ?? 'COMP';
                      return i.amountMinor !== null
                        ? `${code}:${majorNumber(i.amountMinor)}`
                        : `${code}:${((i.basisPoints ?? 0) / 100).toFixed(0)}%`;
                    })
                    .join(', ')
                : 'Base Package';

            allRows.push({
              id: pkg.id,
              cells: {
                employeeCode: emp.employeeCode,
                employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
                department: emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
                effectiveFrom: pkg.effectiveFrom,
                effectiveTo: pkg.effectiveTo ?? 'Current',
                monthlyCtcMajor: majorNumber(pkg.monthlyCtcMinor),
                currency: pkg.currency,
                components: compSummary,
                reason: pkg.reason ?? '—',
              },
            });
          }
        });

        return {
          title: 'Employee-Wise Salary History Report',
          description: 'Historical & current monthly CTC structures, effective periods, and revision reasons.',
          columns: [
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'effectiveFrom', label: 'Effective From' },
            { key: 'effectiveTo', label: 'Effective To' },
            { key: 'monthlyCtcMajor', label: `Monthly CTC (${currency})`, align: 'right' },
            { key: 'components', label: 'Components' },
            { key: 'reason', label: 'Revision Reason' },
          ],
          allRows,
          summary: [
            { label: 'Salary Records', value: String(allRows.length) },
            { label: 'Employees Covered', value: String(latestCtcByEmp.length) },
          ],
          chartTitle: 'Current Monthly CTC by Employee',
          chartPrimaryLabel: `Monthly CTC (${currency})`,
          chartSeries: latestCtcByEmp.slice(0, 15),
        };
      }
    }
  }
}
