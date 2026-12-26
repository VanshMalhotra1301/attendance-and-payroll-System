import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  RATE_LIMIT_POLICIES,
  requireAuthenticatedUser,
} from '@/server/http';

export const runtime = 'nodejs';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.apiMutation,
      session.userId,
    );
    const { id } = await context.params;
    const res = await getContainer().services.auth.revokeMySession(
      session.ctx,
      session.sessionId,
      id,
    );
    const response = okResponse(res, requestId, 200, undefined, rateHeaders);
    if (res.revokedCurrent) {
      response.cookies.delete(getRuntimeConfig().sessionCookieName);
    }
    return response;
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
