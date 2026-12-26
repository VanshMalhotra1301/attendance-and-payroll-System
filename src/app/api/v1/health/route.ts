import { getRuntimeConfig } from '@infra/config/runtime';
import { pingDatabase } from '@infra/persistence/prisma/prisma-client';
import { getRequestId, okResponse } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  const config = getRuntimeConfig();

  const databaseConnected =
    config.adapterMode === 'prisma' ? await pingDatabase() : false;
  const healthy = config.adapterMode === 'memory' || databaseConnected;

  return okResponse(
    {
      status: healthy ? 'ok' : 'degraded',
      organisation: 'Bhawani Auto Parts Pvt. Ltd.',
      adapterMode: config.adapterMode,
      mockAuthAllowed: config.mockAuthAllowed,
      databaseConnected,
      phase: 'production-supabase-vercel',
    },
    requestId,
    healthy ? 200 : 503,
  );
}
