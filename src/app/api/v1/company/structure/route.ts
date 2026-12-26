import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const structure = await getContainer().services.company.listStructure(ctx);
    return okResponse(structure, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
