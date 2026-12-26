import { CreateLeaveTypeSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAuthenticatedUser,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const types = await getContainer().services.leave.listLeaveTypes(ctx);
    return okResponse(types, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('leave:policy:manage', { requestId, request });
    const body = await parseJsonBody(request, CreateLeaveTypeSchema);
    const created = await getContainer().services.leave.createLeaveType(ctx, body);
    return okResponse(created, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
