import { AdjustLeaveBalanceSchema } from '@shared/contracts';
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
    const { ctx } = await requirePermission('leave:approve', { requestId, request });
    const body = await parseJsonBody(request, AdjustLeaveBalanceSchema);
    const updated = await getContainer().services.leave.adjustBalance(ctx, body);
    return okResponse(updated, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
