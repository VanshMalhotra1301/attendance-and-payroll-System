import { PaginationQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId') ?? undefined;
    const pagination = PaginationQuerySchema.parse({
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
    });
    const result = await getContainer().services.payroll.listPayslips(ctx, pagination, employeeId);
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
