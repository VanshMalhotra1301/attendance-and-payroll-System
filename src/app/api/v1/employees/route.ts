import { CreateEmployeeSchema, EmployeeQuerySchema, PaginationQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAuthenticatedUser,
  requirePermission,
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
    const query = EmployeeQuerySchema.parse({
      search: searchParams.get('search') ?? undefined,
      status: searchParams.get('status') || undefined,
      branchId: searchParams.get('branchId') || undefined,
      departmentId: searchParams.get('departmentId') || undefined,
      designationId: searchParams.get('designationId') || undefined,
      includeArchived: searchParams.get('includeArchived') ?? undefined,
      sortBy: searchParams.get('sortBy') ?? undefined,
      sortOrder: searchParams.get('sortOrder') ?? undefined,
    });

    const result = await getContainer().services.employee.listEmployees(
      ctx,
      {
        search: query.search,
        status: query.status,
        branchId: query.branchId,
        departmentId: query.departmentId,
        designationId: query.designationId,
        includeArchived: query.includeArchived,
      },
      {
        page: pagination.page,
        pageSize: pagination.pageSize,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
      },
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

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('employee:manage', { requestId, request });
    const body = await parseJsonBody(request, CreateEmployeeSchema);
    const created = await getContainer().services.employee.createEmployee(ctx, body);
    return okResponse(created, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
