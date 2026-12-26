import { getContainer } from '@infra/container';
import { binaryResponse, errorResponse, getRequestId, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { id } = await context.params;
    const { filename, bytes } = await getContainer().services.payroll.generatePayslipPdf(ctx, id);
    return binaryResponse(bytes, 'application/pdf', filename, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
