import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { id } = await context.params;
    const slip = await getContainer().services.payroll.getPayslipById(ctx, id);
    return okResponse(slip, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
