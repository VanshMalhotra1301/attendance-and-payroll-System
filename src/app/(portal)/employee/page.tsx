import { hasAnyPermission, hasPermission } from '@shared/kernel';
import { DashboardShell, type SidebarNavItem } from '@components/layout/dashboard-shell';
import { getEmployeeDashboardData } from '@/server/dashboard-gateway';
import {
  EmployeeSelfServicePortal,
  type EmployeePortalTab,
} from '@features/employee/ui/employee-self-service-portal';

export const dynamic = 'force-dynamic';

const VALID_TABS: readonly EmployeePortalTab[] = [
  'overview',
  'attendance',
  'leaves',
  'compensation',
  'profile',
  'notifications',
];

export default async function EmployeePortalPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ tab }, data] = await Promise.all([searchParams, getEmployeeDashboardData()]);
  const initialTab: EmployeePortalTab = VALID_TABS.includes(tab as EmployeePortalTab)
    ? (tab as EmployeePortalTab)
    : 'overview';

  const navItems: SidebarNavItem[] = [
    { id: 'overview', label: 'My Dashboard', href: '/employee?tab=overview', icon: 'dashboard' },
    { id: 'attendance', label: 'Attendance & Calendar', href: '/employee?tab=attendance', icon: 'attendance' },
    { id: 'leaves', label: 'Leaves & Holidays', href: '/employee?tab=leaves', icon: 'leave' },
    { id: 'compensation', label: 'Salary & Slips', href: '/employee?tab=compensation', icon: 'payroll' },
    { id: 'profile', label: 'My Profile', href: '/employee?tab=profile', icon: 'users' },
    {
      id: 'notifications',
      label:
        data.notifications.unreadCount > 0
          ? `Notifications (${data.notifications.unreadCount})`
          : 'Notifications',
      href: '/employee?tab=notifications',
      icon: 'settings',
    },
    ...(data.actor.role !== 'EMPLOYEE'
      ? [{ id: 'admin-back', label: 'Management Portal', href: '/admin', icon: 'company' as const }]
      : []),
    ...(hasPermission(data.actor, 'audit:read')
      ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
      : []),
    ...(hasAnyPermission(data.actor, ['reports:employee:read', 'reports:payroll:read'])
      ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
      : []),
  ];

  return (
    <DashboardShell
      actor={data.actor}
      title={data.profile ? data.profile.fullName : 'Employee Portal'}
      navItems={navItems}
      activeNavId={initialTab}
    >
      <EmployeeSelfServicePortal
        initialTab={initialTab}
        companyTimezone={data.settings.timezone}
        profile={data.profile}
        salaryHistory={data.salaryHistory}
        calendarSummary={data.calendarSummary}
        initialAttendance={data.attendance}
        initialRegularizations={data.regularizations}
        initialLeaveBalances={data.leaveBalances}
        initialLeaveRequests={data.leaveRequests}
        leaveTypes={data.leaveTypes}
        holidays={data.holidays}
        payslips={data.payslips}
        salaryPayments={data.salaryPayments}
        initialAdvances={data.advances}
        bonuses={data.bonusItems}
        initialNotifications={data.notifications}
        shifts={data.shifts}
      />
    </DashboardShell>
  );
}
