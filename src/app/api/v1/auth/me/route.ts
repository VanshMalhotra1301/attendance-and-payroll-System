import { UpdateOwnProfileSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
  requireAuthenticatedUser,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const profile = await getContainer().services.auth.getMyAccountProfile(session.ctx);
    return okResponse({ actor: session.actor, profile }, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.apiMutation,
      session.userId,
    );
    const body = await parseJsonBody(request, UpdateOwnProfileSchema);
    const profile = await getContainer().services.auth.updateOwnProfile(session.ctx, body);
    return okResponse({ profile }, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
