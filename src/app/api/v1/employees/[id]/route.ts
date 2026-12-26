import { UpdateEmployeeSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireEmployeeAccess,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const { ctx } = await requireEmployeeAccess({
      requestId,
      request,
      targetEmployeeId: id,
      managerReadPermission: 'employee:read_all',
    });
    const employee = await getContainer().services.employee.getEmployeeById(ctx, id);
    return okResponse(employee, requestId);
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
    const { ctx } = await requirePermission('employee:manage', { requestId, request });
    const { id } = await context.params;
    const body = await parseJsonBody(request, UpdateEmployeeSchema);
    const updated = await getContainer().services.employee.updateEmployee(ctx, id, body);
    return okResponse(updated, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
