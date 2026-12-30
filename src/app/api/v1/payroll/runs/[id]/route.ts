import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  requireAnyPermission,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(['payroll:read_all', 'payroll:manage'], {
      requestId,
      request,
    });
    const { id } = await context.params;
    const detail = await getContainer().services.payroll.getRunDetail(ctx, id);
    return okResponse(detail, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const { id } = await context.params;
    const result = await getContainer().services.payroll.deletePayrollRun(ctx, id);
    return okResponse(result, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
