import { hasPermission } from '@shared/kernel';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { UsersRolesPanel } from '@features/admin/ui/users-roles-panel';
import { getUsersRolesPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminUsersRolesPage() {
  const data = await getUsersRolesPageData();

  const navItems: SidebarNavItem[] = [
    { id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' },
    { id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' },
    ...(hasPermission(data.actor, 'audit:read')
      ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
      : []),
    ...(hasPermission(data.actor, 'reports:employee:read') || hasPermission(data.actor, 'reports:payroll:read')
      ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title="Users & Access"
      navItems={navItems}
      activeNavId="users"
    >
      <UsersRolesPanel
        initialUsers={data.users}
        employees={data.employees}
        currentUserId={data.actor.userId}
        isOwner={data.isOwner}
        organisationSettings={data.settings}
        initialActivity={data.initialActivity}
      />
    </DashboardShell>
  );
}
