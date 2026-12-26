import { hasPermission } from '@shared/kernel';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { AuditLogsExplorer } from '@features/audit/ui/audit-logs-explorer';
import { getAuditLogsPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminAuditLogsPage() {
  const data = await getAuditLogsPageData();

  const navItems: SidebarNavItem[] = [
    { id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' },
    { id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' },
    ...(hasPermission(data.actor, 'users:manage')
      ? [{ id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' as const }]
      : []),
    ...(hasPermission(data.actor, 'reports:employee:read') || hasPermission(data.actor, 'reports:payroll:read')
      ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title="Audit Logs"
      navItems={navItems}
      activeNavId="audit"
    >
      <AuditLogsExplorer
        initialLogs={data.initialLogs.items}
        initialPagination={{
          page: data.initialLogs.page,
          pageSize: data.initialLogs.pageSize,
          totalItems: data.initialLogs.totalItems,
          totalPages: data.initialLogs.totalPages,
        }}
        userOptions={data.userOptions}
      />
    </DashboardShell>
  );
}
