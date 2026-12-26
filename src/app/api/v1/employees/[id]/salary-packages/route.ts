import { CreateSalaryRevisionSchema } from '@shared/contracts';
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
      managerReadPermission: 'employee:salary:read_all',
    });
    const history = await getContainer().services.employee.listSalaryHistory(ctx, id);
    return okResponse(history, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('employee:salary:write', { requestId, request });
    const { id } = await context.params;
    const body = await parseJsonBody(request, CreateSalaryRevisionSchema);
    const history = await getContainer().services.employee.reviseSalaryPackage(ctx, id, body);
    return okResponse(history, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
