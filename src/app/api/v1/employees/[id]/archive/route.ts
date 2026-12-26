import { ArchiveEmployeeSchema } from '@shared/contracts';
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
    const { ctx } = await requirePermission('employee:manage', { requestId, request });
    const { id } = await context.params;
    const body = await parseJsonBody(request, ArchiveEmployeeSchema);
    const archived = await getContainer().services.employee.archiveEmployee(ctx, id, body);
    return okResponse(archived, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
