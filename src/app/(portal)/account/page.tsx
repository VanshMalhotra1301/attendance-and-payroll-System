import { hasAnyPermission, hasPermission } from '@shared/kernel';
import { isManagementRole } from '@shared/security/permissions';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { AccountSecurityPortal } from '@features/auth/ui/account-security-portal';
import { getAccountSecurityPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AccountSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ forcePasswordChange?: string }>;
}) {
  const [{ forcePasswordChange }, data] = await Promise.all([
    searchParams,
    getAccountSecurityPageData(),
  ]);

  const isMgmt = isManagementRole(data.actor.role);
  const canUsers = hasAnyPermission(data.actor, ['users:manage', 'users:employees:manage']);

  const navItems: SidebarNavItem[] = [
    ...(isMgmt
      ? [{ id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' as const }]
      : []),
    ...(canUsers
      ? [{ id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' as const }]
      : []),
    ...(data.actor.employeeId
      ? [{ id: 'employee', label: 'Employee Portal', href: '/employee', icon: 'users' as const }]
      : []),
    { id: 'account', label: 'Profile & Security', href: '/account', icon: 'settings' },
    ...(hasPermission(data.actor, 'audit:read')
      ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title="Profile & Security"
      navItems={navItems}
      activeNavId="account"
    >
      <AccountSecurityPortal
        initialProfile={data.profile}
        initialSessions={data.initialSessions}
        initialMfaStatus={data.initialMfaStatus}
        forcePasswordChange={forcePasswordChange === '1'}
        minPasswordLength={data.settings.minPasswordLength}
      />
    </DashboardShell>
  );
}
