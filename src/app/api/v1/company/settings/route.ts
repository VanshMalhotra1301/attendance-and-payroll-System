import { UpdateOrganisationSettingsSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
  requireAuthenticatedUser,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const settings = await getContainer().services.company.getSettings(ctx);
    return okResponse(settings, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('org:settings:write', { requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.apiMutation,
      ctx.actorUserId,
    );
    const body = await parseJsonBody(request, UpdateOrganisationSettingsSchema);
    const updated = await getContainer().services.company.updateSettings(ctx, body);
    return okResponse(updated, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
