import { QrPunchSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireEmployeeAccess,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireEmployeeAccess({ requestId, request });
    const body = await parseJsonBody(request, QrPunchSchema);
    const headerIdem = request.headers.get('idempotency-key') ?? undefined;
    const record = await getContainer().services.attendance.recordQrPunch(ctx, {
      ...body,
      idempotencyKey: body.idempotencyKey ?? headerIdem,
    });
    return okResponse(record, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
