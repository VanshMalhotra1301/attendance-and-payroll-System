import { ManualAttendanceSchema } from '@shared/contracts';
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
    const body = await parseJsonBody(request, ManualAttendanceSchema);
    const record = await getContainer().services.attendance.recordManualAttendance(ctx, body);
    return okResponse(record, requestId, 200);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
