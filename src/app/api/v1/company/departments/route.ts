import { CreateDepartmentSchema } from '@shared/contracts';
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
    const { ctx } = await requirePermission('org:structure:manage', { requestId, request });
    const body = await parseJsonBody(request, CreateDepartmentSchema);
    const dept = await getContainer().services.company.createDepartment(ctx, body);
    return okResponse(dept, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
