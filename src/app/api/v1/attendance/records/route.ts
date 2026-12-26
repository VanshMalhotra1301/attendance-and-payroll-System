import { AttendanceQuerySchema, PaginationQuerySchema } from '@shared/contracts';
import { asLocalDate } from '@shared/kernel';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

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
    const query = AttendanceQuerySchema.parse({
      employeeId: searchParams.get('employeeId') ?? undefined,
      fromDate: searchParams.get('fromDate') ?? undefined,
      toDate: searchParams.get('toDate') ?? undefined,
      status: searchParams.get('status') ?? undefined,
    });
    const result = await getContainer().services.attendance.listRecords(
      ctx,
      {
        employeeId: query.employeeId,
        fromDate: query.fromDate ? asLocalDate(query.fromDate) : undefined,
        toDate: query.toDate ? asLocalDate(query.toDate) : undefined,
        status: query.status,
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
