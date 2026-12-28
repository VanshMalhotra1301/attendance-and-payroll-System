import { AdminWorkspace } from '@features/admin/ui/admin-workspace';
import { getAdminDashboardData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminDashboardPage() {
  const data = await getAdminDashboardData();
  if (!data) return null;

  return (
    <AdminWorkspace
      actor={data.actor}
      organisationSettings={data.settings}
      branches={data.branches}
      departments={data.departments}
      designations={data.designations}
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
  );
}
