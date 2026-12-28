import { PortalHeaderSync } from '@components/layout/portal-shell';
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
  if (!data) return null;
  const initialTab: EmployeePortalTab = VALID_TABS.includes(tab as EmployeePortalTab)
    ? (tab as EmployeePortalTab)
    : 'overview';

  return (
    <>
      <PortalHeaderSync
        title={data.profile ? data.profile.fullName : 'Employee Portal'}
        unreadNotifications={data.notifications.unreadCount}
      />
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
        salaryLedger={data.salaryLedger}
        bonuses={data.bonusItems}
        initialNotifications={data.notifications}
      />
    </>
  );
}
