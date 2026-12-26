import { UpdateSelfProfileSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireEmployeeAccess,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireEmployeeAccess({ requestId, request });
    const profile = await getContainer().services.employee.getSelfProfile(ctx);
    return okResponse(profile, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function PATCH(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireEmployeeAccess({ requestId, request });
    const body = await parseJsonBody(request, UpdateSelfProfileSchema);
    const updated = await getContainer().services.employee.updateSelfProfile(ctx, body);
    return okResponse(updated, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
