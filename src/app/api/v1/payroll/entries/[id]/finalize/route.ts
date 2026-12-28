import { FinalizePayrollEntrySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const { id } = await context.params;
    const body = await parseJsonBody(request, FinalizePayrollEntrySchema);
    const detail = await getContainer().services.payroll.finalizePayrollEntry(ctx, id, body);
    return okResponse(detail, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
