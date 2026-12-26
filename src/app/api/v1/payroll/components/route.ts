import { CreateSalaryComponentSchema } from '@shared/contracts';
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
    const { ctx } = await requireAnyPermission(['payroll:manage', 'payroll:read_all'], {
      requestId,
      request,
    });
    const components = await getContainer().services.payroll.listSalaryComponents(ctx);
    return okResponse(components, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const body = await parseJsonBody(request, CreateSalaryComponentSchema);
    const created = await getContainer().services.payroll.createSalaryComponent(ctx, body);
    return okResponse(created, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
