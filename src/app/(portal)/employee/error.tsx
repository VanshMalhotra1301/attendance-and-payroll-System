'use client';

import Link from 'next/link';
import { Button } from '@components/ui/button';
import { ErrorState } from '@components/ui/error-state';

export default function EmployeePortalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="container py-12">
      <div className="mx-auto max-w-xl space-y-4">
        <ErrorState
          title="Employee Portal Unavailable"
          message="We could not load your personal dashboard at this time."
          onRetry={reset}
        />
        <div className="flex justify-center">
          <Button asChild variant="outline" size="sm">
            <Link href="/login">Sign In Again</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
