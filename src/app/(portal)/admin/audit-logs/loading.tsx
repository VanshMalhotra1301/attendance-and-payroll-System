import { CardGridSkeleton, TableSkeleton } from '@components/ui/skeleton';

export default function AuditLogsLoading() {
  return (
    <div className="space-y-6">
      <CardGridSkeleton count={3} />
      <div className="rounded-lg border bg-card p-6">
        <TableSkeleton rows={8} cols={5} />
      </div>
    </div>
  );
}
