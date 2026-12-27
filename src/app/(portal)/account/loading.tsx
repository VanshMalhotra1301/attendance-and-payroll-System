import { CardGridSkeleton, TableSkeleton } from '@components/ui/skeleton';

export default function AccountSecurityLoading() {
  return (
    <div className="space-y-6">
      <CardGridSkeleton count={2} />
      <div className="rounded-lg border bg-card p-6">
        <TableSkeleton rows={5} cols={3} />
      </div>
    </div>
  );
}
