'use client';

import Link from 'next/link';
import { Button } from '@components/ui/button';
import { ErrorState } from '@components/ui/error-state';

export default function PortalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="container py-12">
      <div className="mx-auto max-w-xl space-y-4">
        <ErrorState
          title="Portal Section Error"
          message="Your request could not be completed or your role does not permit viewing this workspace resource."
          onRetry={reset}
        />
        <div className="flex justify-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link href="/admin">Operations Portal</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/employee">Employee Portal</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
