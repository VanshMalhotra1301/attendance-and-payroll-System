import { AuthShell } from '@components/layout/auth-shell';
import { OwnerSetupForm } from '@features/auth/ui/owner-setup-form';
import { getContainer } from '@infra/container';

export const dynamic = 'force-dynamic';

export default async function InitialOwnerSetupPage() {
  const status = await getContainer().services.auth.getBootstrapStatus();
  const requiresSetupSecret = Boolean(process.env.BOOTSTRAP_OWNER_SETUP_SECRET);
  const setupUiAllowed =
    !status.ownerInitialized &&
    (process.env.NODE_ENV !== 'production' ||
      (process.env.ENABLE_OWNER_SETUP_UI === 'true' && requiresSetupSecret));

  return (
    <AuthShell>
      <OwnerSetupForm
        ownerInitialized={status.ownerInitialized}
        ownerFullName={status.ownerFullName}
        ownerEmailMasked={status.ownerEmailMasked}
        setupUiAllowed={setupUiAllowed}
        requiresSetupSecret={requiresSetupSecret}
      />
    </AuthShell>
  );
}
