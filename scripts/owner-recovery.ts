import { getRuntimeConfig } from '../src/infrastructure/config/runtime';
import { getAppContainer } from '../src/infrastructure/container';
import { getPrismaClient } from '../src/infrastructure/persistence/prisma/prisma-client';

async function main() {
  const config = getRuntimeConfig();
  if (config.adapterMode !== 'prisma') {
    throw new Error('RECOVERY_ERROR: Set ADAPTER_MODE=prisma and DATABASE_URL to recover Owner password.');
  }

  const email = process.env.BOOTSTRAP_OWNER_EMAIL?.trim().toLowerCase();
  const newPassword = process.env.BOOTSTRAP_OWNER_NEW_PASSWORD ?? process.env.BOOTSTRAP_OWNER_PASSWORD;

  if (!email || !newPassword) {
    throw new Error(
      'Missing protected environment variables: set BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_NEW_PASSWORD (or BOOTSTRAP_OWNER_PASSWORD).',
    );
  }

  const container = getAppContainer();
  const res = await container.services.auth.recoverOwnerPasswordCli(
    email,
    newPassword,
    `cli_owner_reset_${Date.now()}`,
  );

  console.log(
    JSON.stringify(
      {
        ownerEmail: res.email,
        passwordUpdated: true,
        sessionsRevoked: true,
        lockCleared: true,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error('Owner CLI recovery error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(async () => {
    await getPrismaClient().$disconnect();
  });
