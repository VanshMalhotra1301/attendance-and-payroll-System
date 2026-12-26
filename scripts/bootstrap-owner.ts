import { getRuntimeConfig } from '../src/infrastructure/config/runtime';
import { getAppContainer } from '../src/infrastructure/container';
import { getPrismaClient } from '../src/infrastructure/persistence/prisma/prisma-client';

async function main() {
  const config = getRuntimeConfig();
  if (config.adapterMode !== 'prisma') {
    throw new Error('BOOTSTRAP_ERROR: Set ADAPTER_MODE=prisma and DATABASE_URL to run initial Owner bootstrap.');
  }

  const container = getAppContainer();
  const existingUsers = await container.repositories.identity.listUsers();
  const existingOwner = existingUsers.find((u) => u.role === 'OWNER' && u.status === 'ACTIVE');
  const settings = await container.repositories.company.getOrganisationSettings();
  const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

  if (existingOwner) {
    if (settings && !settings.bootstrapCompletedAt) {
      await getPrismaClient().organisationSettings.update({
        where: { id: settings.id },
        data: { bootstrapCompletedAt: new Date() },
      });
    }
    console.log(
      JSON.stringify(
        {
          organisation: settings?.businessName ?? 'Bhawani Auto Parts',
          ownerName: existingOwner.fullName,
          ownerEmail: existingOwner.email,
          role: existingOwner.role,
          status: existingOwner.status,
          loginUrl: `${appUrl}/login`,
          creationStatus: 'EXISTING_OWNER_INSPECTED_NO_DUPLICATE_CREATED',
          bootstrapDisabled: true,
        },
        null,
        2,
      ),
    );
    return;
  }

  const fullName = process.env.BOOTSTRAP_OWNER_NAME?.trim();
  const email = process.env.BOOTSTRAP_OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_OWNER_PASSWORD;

  if (!fullName || !email || !password) {
    throw new Error(
      'Missing protected environment variables: BOOTSTRAP_OWNER_NAME, BOOTSTRAP_OWNER_EMAIL, BOOTSTRAP_OWNER_PASSWORD must all be provided.',
    );
  }

  const result = await container.services.auth.bootstrapInitialOwner(
    { fullName, email, password },
    { ipAddress: '127.0.0.1', requestId: `cli_bootstrap_${Date.now()}`, appUrl },
  );

  console.log(
    JSON.stringify(
      {
        organisation: result.organisation,
        ownerName: result.ownerName,
        ownerEmail: result.ownerEmail,
        role: result.role,
        status: result.status,
        loginUrl: result.loginUrl,
        creationStatus: 'INITIAL_OWNER_CREATED',
        bootstrapDisabled: true,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error('Owner bootstrap error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(async () => {
    await getPrismaClient().$disconnect();
  });
