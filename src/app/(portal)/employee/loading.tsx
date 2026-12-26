import { CardGridSkeleton, TableSkeleton } from '@components/ui/skeleton';

export default function EmployeeLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <CardGridSkeleton count={2} />
      <div className="rounded-lg border bg-card p-6">
        <TableSkeleton rows={5} cols={4} />
      </div>
    </div>
  );
}
