import { UpdateShiftWeeklyOffSchema } from '@shared/contracts';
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
    const { ctx } = await requirePermission('org:structure:manage', { requestId, request });
    const { id } = await context.params;
    const body = await parseJsonBody(request, UpdateShiftWeeklyOffSchema);
    const updated = await getContainer().services.company.updateShiftWeeklyOffs(
      ctx,
      id,
      body.weeklyOffDays,
    );
    return okResponse(updated, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
