import {
  CreateLeaveRequestSchema,
  LeaveRequestQuerySchema,
  PaginationQuerySchema,
} from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAuthenticatedUser,
  requireEmployeeAccess,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const pagination = PaginationQuerySchema.parse({
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
    });
    const filter = LeaveRequestQuerySchema.parse({
      employeeId: searchParams.get('employeeId') ?? undefined,
      status: searchParams.get('status') ?? undefined,
    });
    const result = await getContainer().services.leave.listRequests(ctx, pagination, filter);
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
    const { ctx } = await requireEmployeeAccess({ requestId, request });
    const body = await parseJsonBody(request, CreateLeaveRequestSchema);
    const created = await getContainer().services.leave.applyLeave(ctx, body);
    return okResponse(created, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
