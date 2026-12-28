import { AuditLogsExplorer } from '@features/audit/ui/audit-logs-explorer';
import { getAuditLogsPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminAuditLogsPage() {
  const data = await getAuditLogsPageData();
  if (!data) return null;

  return (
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
  );
}
