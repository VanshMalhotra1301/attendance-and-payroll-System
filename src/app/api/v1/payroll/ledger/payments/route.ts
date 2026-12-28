import { RecordAllocatedSalaryPaymentSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:payments:manage', { requestId, request });
    const body = await parseJsonBody(request, RecordAllocatedSalaryPaymentSchema);
    const headerIdem = request.headers.get('idempotency-key') ?? undefined;
    const batch = await getContainer().services.payroll.recordAllocatedSalaryPayment(ctx, {
      ...body,
      idempotencyKey: body.idempotencyKey ?? headerIdem,
    });
    return okResponse(batch, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
