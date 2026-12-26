import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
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
    const updated = await getContainer().services.auth.unlockUserAccount(ctx, id);
    return okResponse(updated, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
