'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LockKeyhole } from 'lucide-react';
import {
  TAB_TOKEN_HEADER,
  clearStoredTabToken,
  getStoredTabToken,
} from '@/lib/tab-session';

export function TabSessionGate() {
  const router = useRouter();
  const [statusMessage, setStatusMessage] = useState('Verifying tab session...');

  useEffect(() => {
    let cancelled = false;

    async function verifyTab() {
      const tabToken = getStoredTabToken();
      if (!tabToken) {
        const nextUrl = `${window.location.pathname}${window.location.search}`;
        const dest =
          nextUrl && nextUrl !== '/'
            ? `/login?next=${encodeURIComponent(nextUrl)}`
            : '/login';
        window.location.replace(dest);
        return;
      }

      try {
        const res = await fetch('/api/v1/auth/me', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            [TAB_TOKEN_HEADER]: tabToken,
          },
        });
        if (!res.ok) {
          clearStoredTabToken();
          if (!cancelled) {
            setStatusMessage('Session ended. Redirecting to sign in...');
            window.location.replace('/login');
          }
          return;
        }
        if (!cancelled) {
          router.refresh();
        }
      } catch {
        clearStoredTabToken();
        if (!cancelled) {
          window.location.replace('/login');
        }
      }
    }

    void verifyTab();
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
      <div className="flex items-center gap-3 rounded-lg border bg-card px-5 py-4 text-sm shadow-sm">
        <LockKeyhole className="h-4 w-4 text-primary" />
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <span className="font-medium text-foreground">{statusMessage}</span>
      </div>
    </div>
  );
}
