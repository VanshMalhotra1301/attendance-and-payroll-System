import { UpdatePayrollPolicySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const { id } = await context.params;
    const body = await parseJsonBody(request, UpdatePayrollPolicySchema);
    const updated = await getContainer().services.payroll.updatePolicy(ctx, id, body);
    return okResponse(updated, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
