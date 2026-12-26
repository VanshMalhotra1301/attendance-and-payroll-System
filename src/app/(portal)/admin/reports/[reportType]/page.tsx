import { hasAnyPermission, hasPermission } from '@shared/kernel';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { ReportsExplorer } from '@features/reporting/ui/reports-explorer';
import { getAdminReportsPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminSpecificReportPage({
  params,
}: {
  params: Promise<{ reportType: string }>;
}) {
  const { reportType } = await params;
  const data = await getAdminReportsPageData(reportType);

  const navItems: SidebarNavItem[] = [
    { id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' },
    { id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' },
    ...(hasPermission(data.actor, 'audit:read')
      ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
      : []),
    ...(hasPermission(data.actor, 'users:manage')
      ? [{ id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' as const }]
      : []),
    ...(data.actor.employeeId && hasAnyPermission(data.actor, ['attendance:self', 'leave:self'])
      ? [{ id: 'self', label: 'Employee Portal', href: '/employee', icon: 'leave' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title={data.initialReport.title}
      navItems={navItems}
      activeNavId="reports"
    >
      <ReportsExplorer
        initialReport={data.initialReport}
        employees={data.employees}
        canReadEmployeeReports={data.canReadEmployeeReports}
        canReadPayrollReports={data.canReadPayrollReports}
        canExport={data.canExport}
      />
    </DashboardShell>
  );
}
