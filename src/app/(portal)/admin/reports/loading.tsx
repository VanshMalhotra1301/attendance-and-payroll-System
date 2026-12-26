import { CardGridSkeleton, TableSkeleton } from '@components/ui/skeleton';

export default function SubPageLoading() {
  return (
    <div className="container space-y-6 py-8">
      <CardGridSkeleton count={4} />
      <TableSkeleton rows={6} />
    </div>
  );
}
