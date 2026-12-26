import { CardGridSkeleton, TableSkeleton } from '@components/ui/skeleton';

export default function DashboardLoading() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-6 py-8">
      <CardGridSkeleton count={4} />
      <div className="rounded-lg border bg-card p-6">
        <TableSkeleton rows={6} cols={5} />
      </div>
    </div>
  );
}
