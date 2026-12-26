'use client';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-background p-6 font-sans text-foreground">
        <div className="w-full max-w-md rounded-xl border bg-card p-6 text-center shadow-sm space-y-4">
          <h2 className="text-lg font-semibold">Bhawani Auto Parts Portal Error</h2>
          <p className="text-sm text-muted-foreground">
            Something interrupted this session. Reload the application safely below.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            Reload Portal
          </button>
        </div>
      </body>
    </html>
  );
}
