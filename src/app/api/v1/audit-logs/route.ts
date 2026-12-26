import { ActivityLogQuerySchema, PaginationQuerySchema } from '@shared/contracts';
import { asLocalDate } from '@shared/kernel';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requirePermission } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('audit:read', { requestId, request });
    const { searchParams } = new URL(request.url);
    const pagination = PaginationQuerySchema.parse({
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
    });
    const query = ActivityLogQuerySchema.parse({
      module: searchParams.get('module') || undefined,
      action: searchParams.get('action') || undefined,
      entityType: searchParams.get('entityType') || undefined,
      actorUserId: searchParams.get('actorUserId') || undefined,
      fromDate: searchParams.get('fromDate') || undefined,
      toDate: searchParams.get('toDate') || undefined,
      search: searchParams.get('search') || undefined,
    });
    const result = await getContainer().services.audit.listLogs(
      ctx,
      {
        ...query,
        fromDate: query.fromDate ? asLocalDate(query.fromDate) : undefined,
        toDate: query.toDate ? asLocalDate(query.toDate) : undefined,
      },
      pagination,
    );
    return okResponse(result.items, requestId, 200, {
      page: result.page,
      pageSize: result.pageSize,
      totalItems: result.totalItems,
      totalPages: result.totalPages,
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
