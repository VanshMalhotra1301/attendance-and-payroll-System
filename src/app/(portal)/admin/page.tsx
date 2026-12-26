import { hasAnyPermission, hasPermission } from '@shared/kernel';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { AdminWorkspace } from '@features/admin/ui/admin-workspace';
import { getAdminDashboardData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminDashboardPage() {
  const data = await getAdminDashboardData();

  const canReports = hasAnyPermission(data.actor, [
    'reports:employee:read',
    'reports:payroll:read',
  ]);
  const canAudit = hasPermission(data.actor, 'audit:read');
  const canUsers = hasAnyPermission(data.actor, ['users:manage', 'users:employees:manage']);

  const navItems: SidebarNavItem[] = [
    { id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' },
    ...(canReports
      ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
      : []),
    ...(canAudit
      ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
      : []),
    ...(canUsers
      ? [{ id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' as const }]
      : []),
    ...(data.actor.employeeId
      ? [{ id: 'self', label: 'Employee Portal', href: '/employee', icon: 'leave' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title="Operations Dashboard"
      navItems={navItems}
      activeNavId="overview"
    >
      <AdminWorkspace
        actor={data.actor}
        organisationSettings={data.settings}
        branches={data.branches}
        departments={data.departments}
        designations={data.designations}
        shifts={data.shifts}
        employees={data.employees}
        allEmployees={data.allEmployees}
        employeesPagination={data.employeesPagination}
        attendance={data.attendance}
        regularizations={data.regularizations}
        leaveRequests={data.leaveRequests}
        leaveTypes={data.leaveTypes}
        holidays={data.holidays}
        payrollRuns={data.payrollRuns}
        policies={data.policies}
        salaryComponents={data.salaryComponents}
        advances={data.advances}
        payslips={data.payslips}
        salaryPayments={data.salaryPayments}
        analytics={data.analytics}
        logs={data.logs}
      />
    </DashboardShell>
  );
}
