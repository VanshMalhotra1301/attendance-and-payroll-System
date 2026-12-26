import { GenerateQrTokenSchema } from '@shared/contracts';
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
    const { ctx } = await requirePermission('attendance:manage', { requestId, request });
    const body = await parseJsonBody(request, GenerateQrTokenSchema);
    const token = await getContainer().services.attendance.generateQrToken(ctx, body);
    return okResponse(token, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
