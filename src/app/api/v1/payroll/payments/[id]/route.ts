import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:payments:manage', { requestId, request });
    const { id } = await context.params;
    const result = await getContainer().services.payroll.deleteSalaryPayment(ctx, id);
    return okResponse(result, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
