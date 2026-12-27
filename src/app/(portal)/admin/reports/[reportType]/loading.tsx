import { CardGridSkeleton, TableSkeleton } from '@components/ui/skeleton';

export default function SpecificReportLoading() {
  return (
    <div className="space-y-6">
      <CardGridSkeleton count={4} />
      <div className="rounded-lg border bg-card p-6">
        <TableSkeleton rows={6} cols={5} />
      </div>
    </div>
  );
}
