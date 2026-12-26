import { AuthShell } from '@components/layout/auth-shell';
import { ResetPasswordForm } from '@features/auth/ui/reset-password-form';

export const dynamic = 'force-dynamic';

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return (
    <AuthShell>
      <ResetPasswordForm initialToken={token ?? ''} />
    </AuthShell>
  );
}
