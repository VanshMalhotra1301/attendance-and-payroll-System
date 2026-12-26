import { redirect } from 'next/navigation';
import { isManagementRole } from '@shared/security/permissions';
import { getOptionalAuthenticatedUser } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getOptionalAuthenticatedUser();
  if (session) {
    if (session.actor.mustChangePassword) {
      redirect('/account?forcePasswordChange=1');
    }
    redirect(isManagementRole(session.ctx.role) ? '/admin' : '/employee');
  }
  redirect('/login');
}
