'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ErrorState } from '@components/ui/error-state';
import { Button } from '@components/ui/button';

export default function RootRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error:', error.message);
  }, [error]);

  return (
    <main className="container flex min-h-[70vh] flex-col items-center justify-center py-12">
      <div className="w-full max-w-lg space-y-4">
        <ErrorState
          title="Unable to Render Page"
          message="An unexpected application error occurred while rendering this view. No sensitive data has been exposed."
          onRetry={reset}
        />
        <div className="flex justify-center">
          <Button asChild variant="outline" size="sm">
            <Link href="/login">Return to Sign In</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
