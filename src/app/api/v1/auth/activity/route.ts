import { AuthActivityQuerySchema, PaginationQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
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
    const pagination = PaginationQuerySchema.parse({
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
    });
    const filter = AuthActivityQuerySchema.parse({
      userId: searchParams.get('userId') || undefined,
      outcome: searchParams.get('outcome') || undefined,
      action: searchParams.get('action') || undefined,
      fromDate: searchParams.get('fromDate') || undefined,
      toDate: searchParams.get('toDate') || undefined,
    });

    const data = await getContainer().services.auth.listAuthActivity(ctx, filter, pagination);
    return okResponse(data, requestId, 200, {
      page: data.loginAttempts.page,
      pageSize: data.loginAttempts.pageSize,
      totalItems: data.loginAttempts.totalItems,
      totalPages: data.loginAttempts.totalPages,
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
