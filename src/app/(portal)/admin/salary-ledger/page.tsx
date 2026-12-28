import { PortalHeaderSync } from '@components/layout/portal-shell';
import { SalaryLedgerPanel } from '@features/payroll/ui/salary-ledger-panel';
import { getAdminSalaryLedgerPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminSalaryLedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ employeeId?: string }>;
}) {
  const [{ employeeId }, data] = await Promise.all([
    searchParams,
    getAdminSalaryLedgerPageData(),
  ]);
  if (!data) return null;

  let activeEmployeeLedger = data.initialEmployeeLedger;
  if (
    employeeId &&
    employeeId !== data.initialEmployeeLedger?.employee.id &&
    data.overview.employees.some((e) => e.employeeId === employeeId)
  ) {
    activeEmployeeLedger = await data.loadEmployeeLedger(employeeId);
  }

  return (
    <>
      <PortalHeaderSync title="Salary Ledger" />
      <SalaryLedgerPanel
        initialOverview={data.overview}
        initialEmployeeLedger={activeEmployeeLedger}
        userNamesById={data.userNamesById}
        canManagePayroll={data.canManagePayroll}
        canManagePayments={data.canManagePayments}
        canExportReports={data.canExportReports}
      />
    </>
  );
}
