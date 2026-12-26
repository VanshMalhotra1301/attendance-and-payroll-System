import { AuthShell } from '@components/layout/auth-shell';
import { AcceptInviteForm } from '@features/auth/ui/accept-invite-form';

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  return (
    <AuthShell>
      <AcceptInviteForm initialToken={token ?? ''} />
    </AuthShell>
  );
}
