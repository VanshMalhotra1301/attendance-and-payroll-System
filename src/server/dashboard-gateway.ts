import { redirect } from 'next/navigation';
import type {
  ActivityLogDto,
  AttendanceRecordDto,
  AttendanceRegularizationDto,
  EmployeeAdvanceDto,
  EmployeeDocumentDto,
  LeaveRequestDto,
  LeaveTypeDto,
  PayrollPolicyDto,
  PayrollRunDto,
  PayslipDto,
  ReportType,
  SalaryComponentDto,
  SalaryPackageDto,
  SalaryPaymentDto,
  UserRoleSummaryDto,
} from '@shared/contracts';
import {
  formatMoneyFromMinor,
  hasAnyPermission,
  hasPermission,
} from '@shared/kernel';
import { isManagementRole } from '@shared/security/permissions';
import { getContainer } from '@infra/container';
import {
  getOptionalAuthenticatedUser,
  hasActiveCookieSessionForTabGate,
} from './auth/guards';

async function resolvePortalSessionOrDeferToGate() {
  const session = await getOptionalAuthenticatedUser();
  if (session) return session;
  const canVerifyTab = await hasActiveCookieSessionForTabGate();
  if (canVerifyTab) return null;
  redirect('/login');
}

const REPORT_SLUG_TO_TYPE: Record<string, ReportType> = {
  'daily-monthly-attendance': 'DAILY_MONTHLY_ATTENDANCE',
  'employee-attendance': 'EMPLOYEE_ATTENDANCE',
  'employee-directory': 'EMPLOYEE_DIRECTORY',
  'monthly-payroll': 'MONTHLY_PAYROLL',
  'salary-payments': 'SALARY_PAYMENTS',
  'salary-ledger': 'SALARY_LEDGER',
  advances: 'ADVANCES',
  'leave-summary': 'LEAVE_SUMMARY',
  'salary-history': 'SALARY_HISTORY',
};

export async function getAdminDashboardData() {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');
  if (!isManagementRole(session.ctx.role)) {
    redirect('/employee');
  }

  const ctx = session.ctx;
  const container = getContainer();

  const canReadEmployees = hasPermission(ctx, 'employee:read_all');
  const canReadAttendance = hasPermission(ctx, 'attendance:read_all');
  const canReadLeaves = hasPermission(ctx, 'leave:read_all');
  const canReadPayroll = hasAnyPermission(ctx, ['payroll:manage', 'payroll:read_all']);
  const canReadAudit = hasPermission(ctx, 'audit:read');
  const canViewAnalytics = hasAnyPermission(ctx, [
    'reports:employee:read',
    'reports:payroll:read',
    'attendance:read_all',
    'payroll:read_all',
  ]);

  // Fetch all independent workspace resources in a single parallel wave (zero sequential waterfall).
  const [
    settings,
    structure,
    holidays,
    allEmpPage,
    leaveTypes,
    analytics,
    attPage,
    regList,
    leaveReqPage,
    runPage,
    policies,
    salaryComponents,
    advPage,
    payslipsPage,
    salaryPayments,
    logsPage,
  ] = await Promise.all([
    container.services.company.getSettings(ctx),
    container.services.company.listStructure(ctx),
    container.services.company.listHolidays(ctx),
    canReadEmployees
      ? container.services.employee.listEmployees(
          ctx,
          { includeArchived: true },
          { page: 1, pageSize: 200, sortBy: 'employeeCode', sortOrder: 'asc' },
        )
      : Promise.resolve({ items: [], totalItems: 0, page: 1, pageSize: 200, totalPages: 1 }),
    container.services.leave.listLeaveTypes(ctx),
    canViewAnalytics
      ? container.services.reporting.getAdminAnalytics(ctx)
      : Promise.resolve(null),
    canReadAttendance
      ? container.services.attendance.listRecords(ctx, {}, { page: 1, pageSize: 50 })
      : Promise.resolve({ items: [] as AttendanceRecordDto[] }),
    canReadAttendance
      ? container.services.attendance.listRegularizations(ctx, {})
      : Promise.resolve([] as AttendanceRegularizationDto[]),
    canReadLeaves
      ? container.services.leave.listRequests(ctx, { page: 1, pageSize: 40 }, {})
      : Promise.resolve({ items: [] as LeaveRequestDto[] }),
    canReadPayroll
      ? container.services.payroll.listRuns(ctx, { page: 1, pageSize: 12 })
      : Promise.resolve({ items: [] as PayrollRunDto[] }),
    canReadPayroll
      ? container.services.payroll.listPolicies(ctx)
      : Promise.resolve([] as PayrollPolicyDto[]),
    canReadPayroll
      ? container.services.payroll.listSalaryComponents(ctx)
      : Promise.resolve([] as SalaryComponentDto[]),
    hasAnyPermission(ctx, ['payroll:advances:manage', 'payroll:read_all'])
      ? container.services.payroll.listAdvances(ctx, { page: 1, pageSize: 30 })
      : Promise.resolve({ items: [] as EmployeeAdvanceDto[] }),
    canReadPayroll
      ? container.services.payroll.listPayslips(ctx, { page: 1, pageSize: 30 })
      : Promise.resolve({ items: [] as PayslipDto[] }),
    hasAnyPermission(ctx, ['payroll:payments:manage', 'payroll:read_all'])
      ? container.services.payroll.listSalaryPayments(ctx, {})
      : Promise.resolve([] as SalaryPaymentDto[]),
    canReadAudit
      ? container.services.audit.listLogs(ctx, {}, { page: 1, pageSize: 20 })
      : Promise.resolve({ items: [] as ActivityLogDto[] }),
  ]);

  const nonArchivedEmps = allEmpPage.items.filter((e) => !e.archivedAt);
  const empPage =
    allEmpPage.totalItems <= 200
      ? {
          items: nonArchivedEmps.slice(0, 10),
          page: 1,
          pageSize: 10,
          totalItems: nonArchivedEmps.length,
          totalPages: Math.max(1, Math.ceil(nonArchivedEmps.length / 10)),
        }
      : await container.services.employee.listEmployees(
          ctx,
          { includeArchived: false },
          { page: 1, pageSize: 10, sortBy: 'employeeCode', sortOrder: 'asc' },
        );

  const formattedRuns = runPage.items.map((r) => ({
    ...r,
    totalGrossFormatted: formatMoneyFromMinor(r.totalGrossMinor, settings.currency),
    totalNetFormatted: formatMoneyFromMinor(r.totalNetMinor, settings.currency),
  }));

  const formattedAdvances = advPage.items.map((a) => ({
    ...a,
    principalFormatted: formatMoneyFromMinor(a.principalAmountMinor, settings.currency),
    remainingFormatted: formatMoneyFromMinor(a.remainingBalanceMinor, settings.currency),
  }));

  return {
    actor: session.actor,
    settings,
    branches: structure.branches,
    departments: structure.departments,
    designations: structure.designations,
    holidays: holidays.holidays,
    employees: empPage.items,
    allEmployees: allEmpPage.items,
    employeesPagination: {
      page: empPage.page,
      pageSize: empPage.pageSize,
      totalItems: empPage.totalItems,
      totalPages: empPage.totalPages,
    },
    attendance: attPage.items,
    regularizations: regList,
    leaveRequests: leaveReqPage.items,
    leaveTypes: leaveTypes as LeaveTypeDto[],
    payrollRuns: formattedRuns,
    policies,
    salaryComponents,
    advances: formattedAdvances,
    payslips: payslipsPage.items,
    salaryPayments,
    analytics,
    logs: logsPage.items,
  };
}

export async function getAdminReportsPageData(reportTypeParam?: string) {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');
  if (!isManagementRole(session.ctx.role)) {
    redirect('/employee');
  }

  const ctx = session.ctx;
  const canReadEmployeeReports = hasPermission(ctx, 'reports:employee:read');
  const canReadPayrollReports = hasPermission(ctx, 'reports:payroll:read');
  if (!canReadEmployeeReports && !canReadPayrollReports) {
    redirect('/admin?error=forbidden');
  }

  const container = getContainer();
  const normalizedSlug = reportTypeParam?.toLowerCase().trim() ?? '';
  const defaultReport: ReportType = canReadEmployeeReports
    ? 'DAILY_MONTHLY_ATTENDANCE'
    : 'MONTHLY_PAYROLL';

  const resolvedType: ReportType =
    REPORT_SLUG_TO_TYPE[normalizedSlug] ??
    (['DAILY_MONTHLY_ATTENDANCE', 'EMPLOYEE_ATTENDANCE', 'EMPLOYEE_DIRECTORY', 'MONTHLY_PAYROLL', 'SALARY_PAYMENTS', 'SALARY_LEDGER', 'ADVANCES', 'LEAVE_SUMMARY', 'SALARY_HISTORY'].includes(
      normalizedSlug.toUpperCase(),
    )
      ? (normalizedSlug.toUpperCase() as ReportType)
      : defaultReport);

  const [settings, empPage, initialReport] = await Promise.all([
    container.services.company.getSettings(ctx),
    container.services.employee.listEmployees(
      ctx,
      { includeArchived: true },
      { page: 1, pageSize: 200, sortBy: 'employeeCode', sortOrder: 'asc' },
    ),
    container.services.reporting.runReport(ctx, resolvedType, {
      page: 1,
      pageSize: 20,
    }),
  ]);

  return {
    actor: session.actor,
    settings,
    employees: empPage.items,
    initialReport,
    canReadEmployeeReports,
    canReadPayrollReports,
    canExport: hasPermission(ctx, 'reports:export'),
  };
}

export async function getAdminSalaryLedgerPageData() {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');
  if (!isManagementRole(session.ctx.role)) {
    redirect('/employee');
  }

  const ctx = session.ctx;
  if (!hasAnyPermission(ctx, ['payroll:read_all', 'payroll:payments:manage', 'reports:payroll:read'])) {
    redirect('/admin?error=forbidden');
  }

  const container = getContainer();
  const [settings, overview, userDirectory] = await Promise.all([
    container.services.company.getSettings(ctx),
    container.services.payroll.getSalaryLedgerOverview(ctx),
    container.repositories.identity.listUserDirectory(),
  ]);

  const userNamesById: Record<string, string> = {};
  for (const u of userDirectory) {
    userNamesById[u.id] = u.fullName;
  }

  const defaultEmpId =
    overview.employees.find((e) => e.totalOutstandingMinor > 0)?.employeeId ??
    overview.employees.find((e) => e.unprocessedMonthsCount > 0)?.employeeId ??
    overview.employees[0]?.employeeId ??
    null;

  const initialEmployeeLedger = defaultEmpId
    ? await container.services.payroll.getEmployeeSalaryLedger(ctx, defaultEmpId)
    : null;

  return {
    actor: session.actor,
    settings,
    overview,
    initialEmployeeLedger,
    userNamesById,
    canManagePayroll: hasPermission(ctx, 'payroll:manage'),
    canManagePayments: hasPermission(ctx, 'payroll:payments:manage'),
    canExportReports: hasPermission(ctx, 'reports:export'),
    loadEmployeeLedger: (employeeId: string) =>
      container.services.payroll.getEmployeeSalaryLedger(ctx, employeeId),
  };
}

export async function getEmployeeProfileAdminData(employeeId: string) {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');
  if (!isManagementRole(session.ctx.role)) {
    redirect('/employee');
  }

  const ctx = session.ctx;
  if (!hasPermission(ctx, 'employee:read_all')) {
    redirect('/admin?error=forbidden');
  }

  const canReadSalary = hasPermission(ctx, 'employee:salary:read_all');
  const canWriteSalary = hasPermission(ctx, 'employee:salary:write');
  const canManageEmployee = hasPermission(ctx, 'employee:manage');
  const canReadAudit = hasPermission(ctx, 'audit:read');

  const container = getContainer();
  const [settings, structure, employee, salaryHistory, documents, logsPage] =
    await Promise.all([
      container.services.company.getSettings(ctx),
      container.services.company.listStructure(ctx),
      container.services.employee.getEmployeeById(ctx, employeeId),
      canReadSalary
        ? container.services.employee.listSalaryHistory(ctx, employeeId)
        : Promise.resolve([] as SalaryPackageDto[]),
      container.services.employee.listDocuments(ctx, employeeId),
      canReadAudit
        ? container.services.audit.listLogs(ctx, {}, { page: 1, pageSize: 25 })
        : Promise.resolve({ items: [] as ActivityLogDto[] }),
    ]);

  return {
    actor: session.actor,
    settings,
    employee,
    salaryHistory,
    documents: documents as EmployeeDocumentDto[],
    canReadSalary,
    canWriteSalary,
    canManageEmployee,
    branches: structure.branches,
    departments: structure.departments,
    designations: structure.designations,
    logs: logsPage.items.filter(
      (l) => l.entityId === employeeId || l.entityType === 'Employee' || l.entityType === 'EmployeeDocument',
    ),
  };
}

export async function getAuditLogsPageData() {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');
  if (!isManagementRole(session.ctx.role)) {
    redirect('/employee');
  }

  const ctx = session.ctx;
  if (!hasPermission(ctx, 'audit:read')) {
    redirect('/admin?error=forbidden');
  }

  const container = getContainer();
  const [settings, rawLogs, userOptions] = await Promise.all([
    container.services.company.getSettings(ctx),
    container.services.audit.listLogs(ctx, {}, { page: 1, pageSize: 50 }, { skipActorNames: true }),
    container.repositories.identity.listUserDirectory(),
  ]);

  const userMap = new Map(userOptions.map((u) => [u.id, u.fullName]));
  const initialLogs = {
    ...rawLogs,
    items: rawLogs.items.map((item) => ({
      ...item,
      actorName: item.actorUserId ? (userMap.get(item.actorUserId) ?? null) : null,
    })),
  };

  return {
    actor: session.actor,
    settings,
    initialLogs,
    userOptions,
  };
}

export async function getUsersRolesPageData() {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');
  if (!isManagementRole(session.ctx.role)) {
    redirect('/employee');
  }

  const ctx = session.ctx;
  if (!hasAnyPermission(ctx, ['users:manage', 'users:employees:manage'])) {
    redirect('/admin?error=forbidden');
  }

  const container = getContainer();
  const [settings, rawUsers, allEmployeesPage, activity] = await Promise.all([
    container.services.company.getSettings(ctx),
    container.repositories.identity.listUsers(),
    container.services.employee.listEmployees(
      ctx,
      { includeArchived: true },
      { page: 1, pageSize: 200, sortBy: 'employeeCode', sortOrder: 'asc' },
    ),
    container.services.auth.listAuthActivity(ctx, {}, { page: 1, pageSize: 30 }, []),
  ]);

  // Share the single rawUsers directory with activity filtering when Admin actor (re-filter without extra SQL query)
  const isOwner = hasPermission(ctx, 'users:manage');
  const ownerIds = new Set(rawUsers.filter((u) => u.role === 'OWNER').map((u) => u.id));
  const filteredActivity = isOwner
    ? activity
    : {
        ...activity,
        loginAttempts: {
          ...activity.loginAttempts,
          items: activity.loginAttempts.items.filter(
            (a) => !a.userId || !ownerIds.has(a.userId),
          ),
        },
      };

  const users = await container.services.auth.listUsers(ctx, undefined, {
    users: rawUsers,
    employees: allEmployeesPage.items,
  });
  const activeEmployees = allEmployeesPage.items.filter(
    (e) => !e.archivedAt && e.status !== 'TERMINATED',
  );

  return {
    actor: session.actor,
    isOwner,
    settings,
    users: users as readonly UserRoleSummaryDto[],
    employees: activeEmployees,
    initialActivity: filteredActivity,
  };
}

export async function getAccountSecurityPageData() {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;

  const ctx = session.ctx;
  const container = getContainer();
  const [settings, profile, sessions, mfaStatus] = await Promise.all([
    container.services.company.getSettings(ctx),
    container.services.auth.getMyAccountProfile(ctx),
    container.services.auth.listMySessions(ctx, session.sessionId),
    container.services.auth.getMfaStatus(ctx),
  ]);

  return {
    actor: session.actor,
    settings,
    profile,
    initialSessions: sessions,
    initialMfaStatus: mfaStatus,
  };
}

export async function getEmployeeDashboardData() {
  const session = await resolvePortalSessionOrDeferToGate();
  if (!session) return null;
  if (session.actor.mustChangePassword) redirect('/account?forcePasswordChange=1');

  const ctx = session.ctx;
  const container = getContainer();
  const now = container.clock.now();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  const settings = await container.services.company.getSettings(ctx);

  if (!ctx.employeeId) {
    const notifications = await container.services.notification.listMyNotifications(ctx, {});
    return {
      actor: session.actor,
      settings,
      profile: null,
      salaryHistory: [],
      calendarSummary: null,
      attendance: [],
      regularizations: [],
      leaveBalances: [],
      leaveRequests: [],
      leaveTypes: [],
      holidays: [],
      payslips: [],
      salaryPayments: [],
      advances: [],
      salaryLedger: null,
      bonusItems: [],
      notifications,
    };
  }

  const [
    profile,
    salaryHistory,
    calendarSummary,
    attendancePage,
    regularizations,
    leaveBalances,
    leaveRequestsPage,
    leaveTypes,
    holidays,
    payslipsPage,
    salaryPayments,
    advancesPage,
    salaryLedger,
    notifications,
  ] = await Promise.all([
    container.services.employee.getSelfProfile(ctx),
    container.services.employee.listSalaryHistory(ctx, ctx.employeeId),
    container.services.attendance.getMonthlyCalendar(ctx, {
      employeeId: ctx.employeeId,
      year: currentYear,
      month: currentMonth,
    }),
    container.services.attendance.listRecords(
      ctx,
      { employeeId: ctx.employeeId },
      { page: 1, pageSize: 31 },
    ),
    container.services.attendance.listRegularizations(ctx, { employeeId: ctx.employeeId }),
    container.services.leave.listBalances(ctx, ctx.employeeId, currentYear),
    container.services.leave.listRequests(ctx, { page: 1, pageSize: 30 }, { employeeId: ctx.employeeId }),
    container.services.leave.listLeaveTypes(ctx),
    container.services.company.listHolidays(ctx, currentYear),
    container.services.payroll.listPayslips(ctx, { page: 1, pageSize: 24 }, ctx.employeeId),
    container.services.payroll.listSalaryPayments(ctx, { employeeId: ctx.employeeId }),
    container.services.payroll.listAdvances(ctx, { page: 1, pageSize: 20 }, ctx.employeeId),
    container.services.payroll.getEmployeeSalaryLedger(ctx, ctx.employeeId),
    container.services.notification.listMyNotifications(ctx, {}),
  ]);

  const bonusItems = payslipsPage.items.slice(0, 12).flatMap((detail) => {
    const rawItems = Array.isArray(detail.snapshot.lineItems)
      ? (detail.snapshot.lineItems as Array<{
          id?: string;
          code?: string;
          name?: string;
          amountMinor?: number;
          notes?: string | null;
        }>)
      : [];
    return rawItems
      .filter((li) => li.code === 'BONUS' || (li.name ?? '').toLowerCase().includes('bonus'))
      .map((li, idx) => ({
        id: li.id ?? `${detail.id}_bonus_${idx}`,
        period: `${detail.year}-${String(detail.month).padStart(2, '0')}`,
        payslipNumber: detail.payslipNumber,
        code: li.code ?? 'BONUS',
        name: li.name ?? 'Bonus',
        amountMinor: Number(li.amountMinor ?? 0),
        currency: detail.currency,
        notes: li.notes ?? null,
      }));
  });

  const formattedAdvances = advancesPage.items.map((a) => ({
    ...a,
    principalFormatted: formatMoneyFromMinor(a.principalAmountMinor, settings.currency),
    remainingFormatted: formatMoneyFromMinor(a.remainingBalanceMinor, settings.currency),
  }));

  return {
    actor: session.actor,
    settings,
    profile,
    salaryHistory,
    calendarSummary,
    attendance: attendancePage.items,
    regularizations,
    leaveBalances,
    leaveRequests: leaveRequestsPage.items,
    leaveTypes,
    holidays: holidays.holidays,
    payslips: payslipsPage.items,
    salaryPayments,
    advances: formattedAdvances,
    salaryLedger,
    bonusItems,
    notifications,
  };
}
