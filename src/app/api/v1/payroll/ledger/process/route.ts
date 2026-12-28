import { ProcessEmployeePendingMonthsSchema } from '@shared/contracts';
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
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const body = await parseJsonBody(request, ProcessEmployeePendingMonthsSchema);
    const headerIdem = request.headers.get('idempotency-key') ?? undefined;
    const result = await getContainer().services.payroll.processPendingMonthsForEmployee(ctx, {
      ...body,
      idempotencyKey: body.idempotencyKey ?? headerIdem,
    });
    return okResponse(result, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
