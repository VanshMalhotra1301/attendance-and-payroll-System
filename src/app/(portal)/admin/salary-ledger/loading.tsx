import { TableSkeleton } from '@components/ui/skeleton';

export default function AdminSalaryLedgerLoading() {
  return <TableSkeleton rows={8} cols={6} />;
}
