import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { PortalShell } from '@components/layout/portal-shell';
import { getOptionalAuthenticatedUser } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const session = await getOptionalAuthenticatedUser();
  if (!session) {
    redirect('/login');
  }

  return <PortalShell actor={session.actor}>{children}</PortalShell>;
}
