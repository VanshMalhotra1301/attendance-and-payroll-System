import { PortalHeaderSync } from '@components/layout/portal-shell';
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
  if (!data) return null;

  return (
    <>
      <PortalHeaderSync title={data.initialReport.title} />
      <ReportsExplorer
        initialReport={data.initialReport}
        employees={data.employees}
        canReadEmployeeReports={data.canReadEmployeeReports}
        canReadPayrollReports={data.canReadPayrollReports}
        canExport={data.canExport}
      />
    </>
  );
}
