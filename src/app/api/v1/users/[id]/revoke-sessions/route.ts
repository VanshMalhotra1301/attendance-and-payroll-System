import { RevokeUserSessionsSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
  requireAnyPermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['users:manage', 'users:employees:manage'],
      { requestId, request },
    );
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.apiMutation,
      ctx.actorUserId,
    );
    const { id } = await context.params;
    const body = await parseJsonBody(request, RevokeUserSessionsSchema);
    const res = await getContainer().services.auth.revokeUserSessionsByAdmin(ctx, id, body);
    return okResponse(res, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
