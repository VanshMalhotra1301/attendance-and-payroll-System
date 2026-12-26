import { CreateBranchSchema } from '@shared/contracts';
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
    const body = await parseJsonBody(request, CreateBranchSchema);
    const branch = await getContainer().services.company.createBranch(ctx, body);
    return okResponse(branch, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
