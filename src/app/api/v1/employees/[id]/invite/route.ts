import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requirePermission } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('employee:manage', { requestId, request });
    const { id } = await context.params;
    const issued = await getContainer().services.employee.issueInviteForEmployee(ctx, id);
    return okResponse(issued, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
