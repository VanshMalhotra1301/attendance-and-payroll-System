import { UploadEmployeeDocumentSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
  requireEmployeeAccess,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const { ctx } = await requireEmployeeAccess({
      requestId,
      request,
      targetEmployeeId: id,
      managerReadPermission: 'employee:read_all',
    });
    const docs = await getContainer().services.employee.listDocuments(ctx, id);
    return okResponse(docs, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('employee:manage', { requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.fileUpload,
      ctx.actorUserId,
    );
    const { id } = await context.params;
    const body = await parseJsonBody(request, UploadEmployeeDocumentSchema);
    const created = await getContainer().services.employee.uploadDocument(ctx, id, body);
    return okResponse(created, requestId, 201, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
