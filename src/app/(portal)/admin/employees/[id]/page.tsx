import { hasAnyPermission, hasPermission } from '@shared/kernel';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { EmployeeProfileClient } from '@features/admin/ui/employee-profile-client';
import { getEmployeeProfileAdminData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminEmployeeProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await getEmployeeProfileAdminData(id);

  const navItems: SidebarNavItem[] = [
    { id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' },
    { id: 'employees', label: 'Employee Profile', href: `/admin/employees/${id}`, icon: 'users' },
    ...(hasAnyPermission(data.actor, ['reports:employee:read', 'reports:payroll:read'])
      ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
      : []),
    ...(hasPermission(data.actor, 'audit:read')
      ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
      : []),
    ...(hasPermission(data.actor, 'users:manage')
      ? [{ id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title={`${data.employee.fullName} (${data.employee.employeeCode})`}
      navItems={navItems}
      activeNavId="employees"
    >
      <EmployeeProfileClient
        initialEmployee={data.employee}
        initialSalaryHistory={data.salaryHistory}
        initialDocuments={data.documents}
        canReadSalary={data.canReadSalary}
        canWriteSalary={data.canWriteSalary}
        canManageEmployee={data.canManageEmployee}
        branches={data.branches}
        departments={data.departments}
        designations={data.designations}
        shifts={data.shifts}
        logs={data.logs}
      />
    </DashboardShell>
  );
}
