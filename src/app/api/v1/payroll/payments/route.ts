import { RecordSalaryPaymentSchema } from '@shared/contracts';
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
    const payrollRunId = searchParams.get('payrollRunId') ?? undefined;
    const employeeId = searchParams.get('employeeId') ?? undefined;
    const rawYear = searchParams.get('year');
    const rawMonth = searchParams.get('month');
    const year = rawYear ? Number(rawYear) : undefined;
    const month = rawMonth ? Number(rawMonth) : undefined;
    const list = await getContainer().services.payroll.listSalaryPayments(ctx, {
      payrollRunId,
      employeeId,
      year: year && Number.isInteger(year) ? year : undefined,
      month: month && Number.isInteger(month) ? month : undefined,
    });
    return okResponse(list, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:payments:manage', { requestId, request });
    const body = await parseJsonBody(request, RecordSalaryPaymentSchema);
    const headerIdem = request.headers.get('idempotency-key') ?? undefined;
    const payment = await getContainer().services.payroll.recordSalaryPayment(ctx, {
      ...body,
      idempotencyKey: body.idempotencyKey ?? headerIdem,
    });
    return okResponse(payment, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
