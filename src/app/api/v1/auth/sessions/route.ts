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

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const sessions = await getContainer().services.auth.listMySessions(
      session.ctx,
      session.sessionId,
    );
    return okResponse(sessions, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function DELETE(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.apiMutation,
      session.userId,
    );
    const res = await getContainer().services.auth.revokeAllMyOtherSessions(
      session.ctx,
      session.sessionId,
    );
    return okResponse(res, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
