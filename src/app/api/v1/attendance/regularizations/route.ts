import { CreateRegularizationSchema, RegularizationQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAuthenticatedUser,
  requireEmployeeAccess,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const query = RegularizationQuerySchema.parse({
      employeeId: searchParams.get('employeeId') ?? undefined,
      status: searchParams.get('status') ?? undefined,
    });
    const list = await getContainer().services.attendance.listRegularizations(ctx, query);
    return okResponse(list, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireEmployeeAccess({ requestId, request });
    const body = await parseJsonBody(request, CreateRegularizationSchema);
    const created = await getContainer().services.attendance.submitRegularization(ctx, body);
    return okResponse(created, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
