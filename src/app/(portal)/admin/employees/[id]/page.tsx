import { PortalHeaderSync } from '@components/layout/portal-shell';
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
  if (!data) return null;

  return (
    <>
      <PortalHeaderSync title={`${data.employee.fullName} (${data.employee.employeeCode})`} />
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
        logs={data.logs}
      />
    </>
  );
}
