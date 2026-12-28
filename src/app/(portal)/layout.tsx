import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { PortalShell } from '@components/layout/portal-shell';
import { TabSessionGate } from '@components/layout/tab-session-gate';
import {
  getOptionalAuthenticatedUser,
  hasActiveCookieSessionForTabGate,
} from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const session = await getOptionalAuthenticatedUser();
  if (session) {
    return <PortalShell actor={session.actor}>{children}</PortalShell>;
  }

  const canVerifyTab = await hasActiveCookieSessionForTabGate();
  if (canVerifyTab) {
    return <TabSessionGate />;
  }

  redirect('/login');
}
