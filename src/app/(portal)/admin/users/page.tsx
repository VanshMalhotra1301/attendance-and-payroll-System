import { UsersRolesPanel } from '@features/admin/ui/users-roles-panel';
import { getUsersRolesPageData } from '@/server/dashboard-gateway';

export const dynamic = 'force-dynamic';

export default async function AdminUsersRolesPage() {
  const data = await getUsersRolesPageData();
  if (!data) return null;

  return (
    <UsersRolesPanel
      initialUsers={data.users}
      employees={data.employees}
      currentUserId={data.actor.userId}
      isOwner={data.isOwner}
      organisationSettings={data.settings}
      initialActivity={data.initialActivity}
    />
  );
}
