import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const res = await getContainer().services.notification.markAllRead(ctx);
    return okResponse(res, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
