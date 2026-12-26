import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requirePermission } from '@/server/http';

export const runtime = 'nodejs';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; docId: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('employee:manage', { requestId, request });
    const { id, docId } = await context.params;
    const result = await getContainer().services.employee.deleteDocument(ctx, id, docId);
    return okResponse(result, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
