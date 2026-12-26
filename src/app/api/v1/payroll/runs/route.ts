import { CreatePayrollRunSchema, PaginationQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAnyPermission,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(['payroll:read_all', 'payroll:manage'], {
      requestId,
      request,
    });
    const { searchParams } = new URL(request.url);
    const pagination = PaginationQuerySchema.parse({
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
    });
    const result = await getContainer().services.payroll.listRuns(ctx, pagination);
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

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const body = await parseJsonBody(request, CreatePayrollRunSchema);
    const headerIdem = request.headers.get('idempotency-key') ?? undefined;
    const detail = await getContainer().services.payroll.createAndCalculateRun(ctx, {
      ...body,
      idempotencyKey: body.idempotencyKey ?? headerIdem,
    });
    return okResponse(detail, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
