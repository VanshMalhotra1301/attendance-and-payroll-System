import { CreateStaffUserSchema, OrgRoleSchema, UserStatusSchema } from '@shared/contracts';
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

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['users:manage', 'users:employees:manage'],
      { requestId, request },
    );
    const { searchParams } = new URL(request.url);
    const roleRaw = searchParams.get('role');
    const statusRaw = searchParams.get('status');
    const search = searchParams.get('search') ?? undefined;
    const lockedOnly = searchParams.get('lockedOnly') === 'true';

    const users = await getContainer().services.auth.listUsers(ctx, {
      role: roleRaw ? OrgRoleSchema.parse(roleRaw) : undefined,
      status: statusRaw ? UserStatusSchema.parse(statusRaw) : undefined,
      search,
      lockedOnly,
    });
    return okResponse(users, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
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
    const body = await parseJsonBody(request, CreateStaffUserSchema);
    const created = await getContainer().services.auth.createUser(ctx, body);
    return okResponse(created, requestId, 201, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
