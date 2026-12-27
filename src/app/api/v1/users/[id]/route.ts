import { UpdateUserRolePermissionsSchema } from '@shared/contracts';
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

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['users:manage', 'users:employees:manage'],
      { requestId, request },
    );
    const { id } = await context.params;
    const detail = await getContainer().services.auth.getUserDetail(ctx, id);
    return okResponse(detail, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function PATCH(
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
    const body = await parseJsonBody(request, UpdateUserRolePermissionsSchema);
    const updated = await getContainer().services.auth.updateUserRoleAndPermissions(
      ctx,
      id,
      body,
    );
    return okResponse(updated, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function DELETE(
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
    const deleted = await getContainer().services.auth.deleteUserByAdmin(ctx, id);
    return okResponse(deleted, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
