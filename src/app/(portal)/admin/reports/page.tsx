import { ReportsExplorer } from '@features/reporting/ui/reports-explorer';
import { getAdminReportsPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminReportsPage() {
  const data = await getAdminReportsPageData();
  if (!data) return null;

  return (
    <ReportsExplorer
      initialReport={data.initialReport}
      employees={data.employees}
      canReadEmployeeReports={data.canReadEmployeeReports}
      canReadPayrollReports={data.canReadPayrollReports}
      canExport={data.canExport}
    />
  );
}
