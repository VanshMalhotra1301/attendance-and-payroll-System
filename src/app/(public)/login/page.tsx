import { redirect } from 'next/navigation';
import { isManagementRole } from '@shared/security/permissions';
import { AuthShell } from '@components/layout/auth-shell';
import { LoginForm } from '@features/auth/ui/login-form';
import { getOptionalAuthenticatedUser } from '@/server/auth/guards';

export const dynamic = 'force-dynamic';

function sanitizeNextPath(raw?: string): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
  if (raw.startsWith('/login') || raw.startsWith('/api/')) return null;
  return raw;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const [params, session] = await Promise.all([searchParams, getOptionalAuthenticatedUser()]);
  if (session) {
    if (session.actor.mustChangePassword) {
      redirect('/account?forcePasswordChange=1');
    }
    const safeNext = sanitizeNextPath(params.next);
    if (safeNext) {
      if (safeNext.startsWith('/admin') && !isManagementRole(session.ctx.role)) {
        redirect('/employee');
      }
      redirect(safeNext);
    }
    redirect(isManagementRole(session.ctx.role) ? '/admin' : '/employee');
  }

  return (
    <AuthShell>
      <LoginForm nextPath={sanitizeNextPath(params.next)} />
    </AuthShell>
  );
}
