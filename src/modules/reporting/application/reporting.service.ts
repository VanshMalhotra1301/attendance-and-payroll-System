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
import { derivePaymentSettlementStatus } from '@modules/payroll/domain/payroll';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import type {
  AdminAnalyticsDto,
  AnalyticsQuery,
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
  buildPayrollTrends,
  computeDailyAttendanceSnapshot,
  computeMonthlyAttendancePercentage,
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
      leaveRequestsPage,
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
      this.attendanceRepo.listRegularizations(ctx, { status: 'PENDING' }, { page: 1, pageSize: 500 }),
      this.leaveRepo.listRequests(ctx, {}, { page: 1, pageSize: 1000 }),
      canViewPayrollMetrics
        ? this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 36 })
        : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 36, totalPages: 1 }),
      canViewPayrollMetrics
        ? this.payrollRepo.listSalaryPayments(ctx, {})
        : Promise.resolve([]),
      canViewPayrollMetrics
        ? this.payrollRepo.listAdvances(ctx, {}, { page: 1, pageSize: 500 })
        : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 500, totalPages: 1 }),
      canViewAuditLogs
        ? this.activityLogRepo.list(ctx, {}, { page: 1, pageSize: 10 })
        : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 10, totalPages: 1 }),
    ]);

    const organisationName = settings?.businessName ?? 'Bhawani Auto Parts Pvt. Ltd.';
    const currency = settings?.currency ?? ctx.orgCurrency ?? 'INR';
    const timezone = settings?.timezone ?? ctx.orgTimezone;

    const nonArchived = employeesPage.items.filter((e) => !e.archivedAt && e.status !== 'TERMINATED');
    const workforceEligible = nonArchived.filter(
      (e) => e.status === 'ACTIVE' || e.status === 'ON_LEAVE',
    );
    const activeEmployees = nonArchived.filter((e) => e.status === 'ACTIVE').length;
    const invitedEmployees = nonArchived.filter((e) => e.status === 'INVITED').length;
    const suspendedEmployees = nonArchived.filter((e) => e.status === 'SUSPENDED').length;

    const approvedLeaves = leaveRequestsPage.items.filter((lr) => lr.status === 'APPROVED');
    const pendingLeavesCount = leaveRequestsPage.items.filter((lr) => lr.status === 'PENDING').length;

    // Pick records for `asOfDate`, or if none exist on exact today (e.g. demo view), keep exact counts from `asOfDate`
    const recordsOnAsOf = monthAttendancePage.items.filter((r) => r.attendanceDate === asOfDate);
    const dailySnapshot = computeDailyAttendanceSnapshot({
      asOfDate,
      activeEmployees: workforceEligible,
      recordsForDate: recordsOnAsOf,
      approvedLeaves,
    });

    const monthlyAttendancePct = computeMonthlyAttendancePercentage(monthAttendancePage.items);
    const attendanceTrends = buildAttendanceTrends(monthAttendancePage.items);

    const activeRuns = runsPage.items.filter((r) => r.status !== 'VOIDED');
    const currentMonthRun =
      activeRuns.find((r) => r.year === year && r.month === month) ??
      [...activeRuns].sort((a, b) => b.year - a.year || b.month - a.month)[0] ??
      null;

    const monthlyPayrollExpenseMinor = currentMonthRun ? Number(currentMonthRun.totalNetMinor) : 0;
    const monthlyPayrollStatus = currentMonthRun?.status ?? 'NOT_GENERATED';

    const paidByRun = new Map<string, bigint>();
    const paidByEntry = new Map<string, bigint>();
    for (const p of payments) {
      if (p.status === 'PAID') {
        paidByRun.set(p.payrollRunId, (paidByRun.get(p.payrollRunId) ?? 0n) + p.amountMinor);
        paidByEntry.set(p.payrollEntryId, (paidByEntry.get(p.payrollEntryId) ?? 0n) + p.amountMinor);
      }
    }

    let pendingSalaryPaymentsMinor = 0n;
    let pendingSalaryPaymentsCount = 0;

    const runsWithPending = activeRuns.filter((run) => {
      if (run.status !== 'FINALIZED' && run.status !== 'PAID') return false;
      const paid = paidByRun.get(run.id) ?? 0n;
      if (run.totalNetMinor <= paid) return false;
      pendingSalaryPaymentsMinor += run.totalNetMinor - paid;
      return true;
    });

    if (runsWithPending.length > 0) {
      const pendingRunEntries = await this.payrollRepo.listEntriesForRuns(
        ctx,
        runsWithPending.map((r) => r.id),
      );
      for (const e of pendingRunEntries) {
        const entryPaid = paidByEntry.get(e.id) ?? 0n;
        if (e.netPayMinor > entryPaid) {
          pendingSalaryPaymentsCount++;
        }
      }
    }

    const activeAdvancesOutstandingMinor = advancesPage.items
      .filter((a) => a.status === 'DISBURSED' || a.status === 'REPAYING')
      .reduce((s, a) => s + a.remainingBalanceMinor, 0n);

    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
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
        lateCount: dailySnapshot.lateCount,
        halfDayCount: dailySnapshot.halfDayCount,
        absentCount: dailySnapshot.absentCount,
        onLeaveCount: dailySnapshot.onLeaveCount,
        monthlyAttendancePct,
        monthlyPayrollExpenseMinor: canViewPayrollMetrics ? monthlyPayrollExpenseMinor : null,
        monthlyPayrollStatus: canViewPayrollMetrics ? monthlyPayrollStatus : 'RESTRICTED',
        pendingSalaryPaymentsMinor: canViewPayrollMetrics ? Number(pendingSalaryPaymentsMinor) : null,
        pendingSalaryPaymentsCount: canViewPayrollMetrics ? pendingSalaryPaymentsCount : null,
        activeAdvancesOutstandingMinor: canViewPayrollMetrics
          ? Number(activeAdvancesOutstandingMinor)
          : null,
        pendingApprovalsCount: pendingLeavesCount + regularizationsPage.items.length,
      },
      attendanceTrends,
      payrollTrends: canViewPayrollMetrics ? buildPayrollTrends(runsPage.items, payments) : [],
      departmentHeadcounts: Array.from(deptCounts.entries())
        .map(([department, count]) => ({ department, count }))
        .sort((a, b) => b.count - a.count),
      recentActivity: logsPage.items.map((l) => ({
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
        'Access to sensitive payroll & salary reports is restricted to Owner and Accounts Manager.',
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
      shifts,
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
      this.companyRepo.listWorkShifts(ctx),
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
      workShifts: shifts,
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

        const allRows: ReportRowDto[] = [];
        const byStatus = new Map<string, number>();

        for (const emp of targetEmployees) {
          byStatus.set(emp.status, (byStatus.get(emp.status) ?? 0) + 1);
          const pkg = canSeeSalary
            ? await this.employeeRepo.findEffectiveSalaryPackage(ctx, emp.id, todayLocal)
            : null;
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
        const [attPage, shifts] = await Promise.all([
          this.attendanceRepo.listRecords(
            ctx,
            { employeeId, fromDate, toDate },
            { page: 1, pageSize: 5000 },
          ),
          this.companyRepo.listWorkShifts(ctx),
        ]);
        const shiftMap = new Map(shifts.map((s) => [s.id, s]));

        const filtered = attPage.items
          .filter((r) => matchesSearch(empMap.get(r.employeeId), [r.attendanceDate, r.status, r.source ?? '']))
          .sort((a, b) =>
            a.attendanceDate !== b.attendanceDate
              ? b.attendanceDate.localeCompare(a.attendanceDate)
              : (empMap.get(a.employeeId)?.employeeCode ?? '').localeCompare(
                  empMap.get(b.employeeId)?.employeeCode ?? '',
                ),
          );

        const dailyMap = new Map<string, { presentOrLate: number; absentOrLeave: number }>();
        let totalWorked = 0;
        let totalOt = 0;

        const allRows: ReportRowDto[] = filtered.map((r) => {
          const emp = empMap.get(r.employeeId);
          totalWorked += r.workedMinutes;
          totalOt += r.overtimeMinutes;
          const bucket = dailyMap.get(r.attendanceDate) ?? { presentOrLate: 0, absentOrLeave: 0 };
          if (r.status === 'PRESENT' || r.status === 'LATE' || r.status === 'HALF_DAY') {
            bucket.presentOrLate += 1;
          } else {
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
              shift: shiftMap.get(r.shiftId)?.code ?? 'GEN',
              status: r.status,
              workedHours: Math.round((r.workedMinutes / 60) * 100) / 100,
              lateMinutes: r.lateMinutes,
              overtimeMinutes: r.overtimeMinutes,
              source: r.source ?? 'WEB',
            },
          };
        });

        return {
          title: 'Daily & Monthly Attendance Report',
          description: 'Day-by-day employee attendance logs evaluated in company timezone.',
          columns: [
            { key: 'attendanceDate', label: 'Date' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'shift', label: 'Shift' },
            { key: 'status', label: 'Status' },
            { key: 'workedHours', label: 'Worked (h)', align: 'right' },
            { key: 'lateMinutes', label: 'Late (m)', align: 'right' },
            { key: 'overtimeMinutes', label: 'OT (m)', align: 'right' },
            { key: 'source', label: 'Source' },
          ],
          allRows,
          summary: [
            { label: 'Total Logs', value: String(filtered.length) },
            { label: 'Attendance %', value: `${computeMonthlyAttendancePercentage(filtered)}%` },
            { label: 'Total Worked', value: `${Math.round((totalWorked / 60) * 10) / 10} hrs` },
            { label: 'Total Overtime', value: `${totalOt} mins` },
          ],
          chartTitle: 'Daily Attendance Trend',
          chartPrimaryLabel: 'Present / Late / Half',
          chartSecondaryLabel: 'Absent / Leave',
          chartSeries: Array.from(dailyMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, val]) => ({
              label: date.slice(5),
              primary: val.presentOrLate,
              secondary: val.absentOrLeave,
            })),
        };
      }

      case 'EMPLOYEE_ATTENDANCE': {
        const attPage = await this.attendanceRepo.listRecords(
          ctx,
          { employeeId, fromDate, toDate },
          { page: 1, pageSize: 5000 },
        );

        const targetEmployees = args.employees.filter((e) => {
          if (employeeId && e.id !== employeeId) return false;
          if (e.archivedAt || e.status === 'TERMINATED') return false;
          return matchesSearch(e);
        });

        const byEmp = new Map<string, typeof attPage.items[number][]>();
        for (const r of attPage.items) {
          const list = byEmp.get(r.employeeId) ?? [];
          list.push(r);
          byEmp.set(r.employeeId, list);
        }

        const allRows: ReportRowDto[] = targetEmployees
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
          .map((emp) => {
            const recs = byEmp.get(emp.id) ?? [];
            const presentDays = recs.filter((r) => r.status === 'PRESENT').length;
            const lateDays = recs.filter((r) => r.status === 'LATE').length;
            const halfDays = recs.filter((r) => r.status === 'HALF_DAY').length;
            const absentDays = recs.filter(
              (r) => r.status === 'ABSENT' || r.status === 'MISSED_PUNCH',
            ).length;
            const leaveDays = recs.filter((r) => r.status === 'ON_LEAVE').length;
            const workedMinutes = recs.reduce((s, r) => s + r.workedMinutes, 0);
            const otMinutes = recs.reduce((s, r) => s + r.overtimeMinutes, 0);
            const pct = computeMonthlyAttendancePercentage(recs);

            return {
              id: emp.id,
              cells: {
                employeeCode: emp.employeeCode,
                employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
                department: emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
                presentDays,
                lateDays,
                halfDays,
                absentDays,
                leaveDays,
                workedHours: Math.round((workedMinutes / 60) * 100) / 100,
                overtimeHours: Math.round((otMinutes / 60) * 100) / 100,
                attendancePct: pct,
              },
            };
          });

        return {
          title: 'Employee-Wise Attendance Summary',
          description: 'Aggregated attendance rate, worked hours, and overtime per employee.',
          columns: [
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'presentDays', label: 'Present', align: 'right' },
            { key: 'lateDays', label: 'Late', align: 'right' },
            { key: 'halfDays', label: 'Half Day', align: 'right' },
            { key: 'absentDays', label: 'Absent', align: 'right' },
            { key: 'leaveDays', label: 'Leave', align: 'right' },
            { key: 'workedHours', label: 'Worked (h)', align: 'right' },
            { key: 'overtimeHours', label: 'OT (h)', align: 'right' },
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
          ],
          chartTitle: 'Worked Hours & Attendance % by Employee',
          chartPrimaryLabel: 'Worked Hours',
          chartSecondaryLabel: 'Attendance %',
          chartSeries: allRows.slice(0, 12).map((r) => ({
            label: String(r.cells.employeeCode),
            primary: Number(r.cells.workedHours ?? 0),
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
          const entries = await this.payrollRepo.listEntriesForRun(ctx, run.id);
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
                payableDays: e.payableDaysHalf / 2,
                lopDays: e.lopDaysHalf / 2,
                grossMajor: majorNumber(e.grossEarningsMinor),
                deductionsMajor: majorNumber(e.totalDeductionsMinor),
                advanceMajor: majorNumber(e.advanceDeductedMinor),
                netMajor: majorNumber(e.netPayMinor),
                paidMajor: majorNumber(paidMinor),
                remainingMajor: majorNumber(remainingMinor),
                settlementStatus: settlement,
              },
            });
          }
        }

        return {
          title: 'Monthly Payroll Report',
          description: 'Calculated & finalized employee-level payroll registers across pay periods.',
          columns: [
            { key: 'period', label: 'Period' },
            { key: 'runStatus', label: 'Run State' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'payableDays', label: 'Pay Days', align: 'right' },
            { key: 'lopDays', label: 'LOP Days', align: 'right' },
            { key: 'grossMajor', label: `Gross (${currency})`, align: 'right' },
            { key: 'deductionsMajor', label: 'Deductions', align: 'right' },
            { key: 'advanceMajor', label: 'Adv. Rec.', align: 'right' },
            { key: 'netMajor', label: 'Net Payable', align: 'right' },
            { key: 'paidMajor', label: 'Paid', align: 'right' },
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
          this.payrollRepo.listRuns(ctx, { page: 1, pageSize: 50 }),
        ]);
        const runMap = new Map(runsPage.items.map((r) => [r.id, r]));

        const filtered = payments.filter((p) => {
          const paidDate = (p.paidAt ?? p.createdAt).toISOString().slice(0, 10);
          if (fromDate && paidDate < fromDate) return false;
          if (toDate && paidDate > toDate) return false;
          const run = runMap.get(p.payrollRunId);
          if (args.year && run && run.year !== args.year) return false;
          if (args.month && run && run.month !== args.month) return false;
          const emp = empMap.get(p.employeeId);
          return matchesSearch(emp, [p.referenceNumber ?? '', p.paymentMethod, p.status]);
        });

        let totalPaidMinor = 0n;
        const byMethod = new Map<string, number>();

        const allRows: ReportRowDto[] = filtered.map((p) => {
          const emp = empMap.get(p.employeeId);
          const run = runMap.get(p.payrollRunId);
          const period = run ? `${run.year}-${String(run.month).padStart(2, '0')}` : '-';
          const paidDate = (p.paidAt ?? p.createdAt).toISOString().slice(0, 10);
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
              amountMajor: majorNumber(p.amountMinor),
              currency: p.currency,
              status: p.status,
            },
          };
        });

        return {
          title: 'Salary Payments Report',
          description: 'Disbursed partial and full salary payouts with bank & method references.',
          columns: [
            { key: 'paidDate', label: 'Paid Date' },
            { key: 'period', label: 'Period' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'paymentMethod', label: 'Method' },
            { key: 'referenceNumber', label: 'Reference #' },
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

      case 'ADVANCES': {
        const advPage = await this.payrollRepo.listAdvances(ctx, { employeeId }, { page: 1, pageSize: 500 });
        const filtered = advPage.items.filter((a) => {
          const created = a.createdAt.toISOString().slice(0, 10);
          if (fromDate && created < fromDate) return false;
          if (toDate && created > toDate) return false;
          const emp = empMap.get(a.employeeId);
          return matchesSearch(emp, [a.reason, a.disbursementRef ?? '', a.status]);
        });

        let totalPrincipal = 0n;
        let totalRemaining = 0n;

        const allRows: ReportRowDto[] = filtered.map((a) => {
          const emp = empMap.get(a.employeeId);
          const recovered = a.principalAmountMinor - a.remainingBalanceMinor;
          totalPrincipal += a.principalAmountMinor;
          totalRemaining += a.remainingBalanceMinor;

          return {
            id: a.id,
            cells: {
              createdDate: a.createdAt.toISOString().slice(0, 10),
              employeeCode: emp?.employeeCode ?? a.employeeId.slice(0, 8),
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              principalMajor: majorNumber(a.principalAmountMinor),
              installmentMajor: majorNumber(a.installmentAmountMinor),
              recoveredMajor: majorNumber(recovered),
              remainingMajor: majorNumber(a.remainingBalanceMinor),
              status: a.status,
              disbursementRef: a.disbursementRef ?? '—',
              reason: a.reason,
            },
          };
        });

        return {
          title: 'Employee Salary Advances Report',
          description: 'Principal disbursed, monthly recovery installments, and remaining advance balances.',
          columns: [
            { key: 'createdDate', label: 'Created' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'principalMajor', label: 'Principal', align: 'right' },
            { key: 'installmentMajor', label: 'Installment', align: 'right' },
            { key: 'recoveredMajor', label: 'Recovered', align: 'right' },
            { key: 'remainingMajor', label: 'Remaining', align: 'right' },
            { key: 'status', label: 'Status' },
            { key: 'disbursementRef', label: 'Ref #' },
          ],
          allRows,
          summary: [
            { label: 'Advances', value: String(filtered.length) },
            { label: 'Total Principal', value: formatMoney(totalPrincipal, currency) },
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

      case 'LATE_ARRIVALS': {
        const attPage = await this.attendanceRepo.listRecords(
          ctx,
          { employeeId, fromDate, toDate },
          { page: 1, pageSize: 5000 },
        );

        const lateRecords = attPage.items
          .filter((r) => r.lateMinutes > 0 || r.status === 'LATE')
          .filter((r) => matchesSearch(empMap.get(r.employeeId), [r.attendanceDate, r.notes ?? '']))
          .sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate));

        const byEmpMins = new Map<string, number>();
        let totalLateMins = 0;

        const allRows: ReportRowDto[] = lateRecords.map((r) => {
          const emp = empMap.get(r.employeeId);
          totalLateMins += r.lateMinutes;
          const empKey = emp?.employeeCode ?? r.employeeId.slice(0, 8);
          byEmpMins.set(empKey, (byEmpMins.get(empKey) ?? 0) + r.lateMinutes);

          return {
            id: r.id,
            cells: {
              attendanceDate: r.attendanceDate,
              employeeCode: empKey,
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              department: emp?.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
              checkInUtc: r.firstCheckInUtc ? r.firstCheckInUtc.toISOString().slice(11, 16) + 'Z' : '—',
              lateMinutes: r.lateMinutes,
              status: r.status,
              isRegularized: r.isRegularized,
            },
          };
        });

        return {
          title: 'Late Arrivals Report',
          description: 'Attendance events exceeding shift grace period with cumulative late minutes.',
          columns: [
            { key: 'attendanceDate', label: 'Date' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'checkInUtc', label: 'Check-In' },
            { key: 'lateMinutes', label: 'Late (mins)', align: 'right' },
            { key: 'status', label: 'Status' },
            { key: 'isRegularized', label: 'Regularized' },
          ],
          allRows,
          summary: [
            { label: 'Late Incidents', value: String(lateRecords.length) },
            { label: 'Total Late Minutes', value: `${totalLateMins} mins` },
          ],
          chartTitle: 'Cumulative Late Minutes by Employee',
          chartPrimaryLabel: 'Late Minutes',
          chartSeries: Array.from(byEmpMins.entries()).map(([label, primary]) => ({
            label,
            primary,
          })),
        };
      }

      case 'OVERTIME': {
        const attPage = await this.attendanceRepo.listRecords(
          ctx,
          { employeeId, fromDate, toDate },
          { page: 1, pageSize: 5000 },
        );

        const otRecords = attPage.items
          .filter((r) => r.overtimeMinutes > 0)
          .filter((r) => matchesSearch(empMap.get(r.employeeId), [r.attendanceDate, r.notes ?? '']))
          .sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate));

        const byEmpOt = new Map<string, number>();
        let totalOtMins = 0;

        const allRows: ReportRowDto[] = otRecords.map((r) => {
          const emp = empMap.get(r.employeeId);
          totalOtMins += r.overtimeMinutes;
          const empKey = emp?.employeeCode ?? r.employeeId.slice(0, 8);
          byEmpOt.set(empKey, (byEmpOt.get(empKey) ?? 0) + r.overtimeMinutes);

          return {
            id: r.id,
            cells: {
              attendanceDate: r.attendanceDate,
              employeeCode: empKey,
              employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : 'Employee',
              department: emp?.departmentId ? (deptMap.get(emp.departmentId) ?? 'General') : 'General',
              workedMinutes: r.workedMinutes,
              overtimeMinutes: r.overtimeMinutes,
              overtimeHours: Math.round((r.overtimeMinutes / 60) * 100) / 100,
              status: r.status,
              source: r.source ?? 'WEB',
            },
          };
        });

        return {
          title: 'Overtime Report',
          description: 'Shift-verified overtime logs eligible for overtime payroll compensation.',
          columns: [
            { key: 'attendanceDate', label: 'Date' },
            { key: 'employeeCode', label: 'Emp ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'department', label: 'Department' },
            { key: 'workedMinutes', label: 'Worked (m)', align: 'right' },
            { key: 'overtimeMinutes', label: 'OT (m)', align: 'right' },
            { key: 'overtimeHours', label: 'OT (h)', align: 'right' },
            { key: 'source', label: 'Source' },
          ],
          allRows,
          summary: [
            { label: 'Overtime Shifts', value: String(otRecords.length) },
            { label: 'Total OT Minutes', value: `${totalOtMins} mins` },
            { label: 'Total OT Hours', value: `${Math.round((totalOtMins / 60) * 100) / 100} hrs` },
          ],
          chartTitle: 'Overtime Minutes by Employee',
          chartPrimaryLabel: 'OT Minutes',
          chartSeries: Array.from(byEmpOt.entries()).map(([label, primary]) => ({
            label,
            primary,
          })),
        };
      }

      case 'SALARY_HISTORY': {
        const components = await this.payrollRepo.listSalaryComponents(ctx);
        const compMap = new Map(components.map((c) => [c.id, c.code]));

        const targetEmployees = args.employees.filter((e) => {
          if (employeeId && e.id !== employeeId) return false;
          return matchesSearch(e);
        });

        const allRows: ReportRowDto[] = [];
        const latestCtcByEmp: ReportChartPointDto[] = [];

        for (const emp of targetEmployees.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))) {
          const packages = await this.employeeRepo.listSalaryPackages(ctx, emp.id);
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
        }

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
