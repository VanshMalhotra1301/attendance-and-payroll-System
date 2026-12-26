import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function InviteAliasPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (token) {
    redirect(`/accept-invite?token=${encodeURIComponent(token)}`);
  }
  redirect('/accept-invite');
}
