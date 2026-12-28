import { AccountSecurityPortal } from '@features/auth/ui/account-security-portal';
import { getAccountSecurityPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AccountSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ forcePasswordChange?: string }>;
}) {
  const [{ forcePasswordChange }, data] = await Promise.all([
    searchParams,
    getAccountSecurityPageData(),
  ]);
  if (!data) return null;

  return (
    <AccountSecurityPortal
      initialProfile={data.profile}
      initialSessions={data.initialSessions}
      initialMfaStatus={data.initialMfaStatus}
      forcePasswordChange={forcePasswordChange === '1'}
      minPasswordLength={data.settings.minPasswordLength}
    />
  );
}
