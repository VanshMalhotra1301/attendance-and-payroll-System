import { BulkAttendanceSchema } from '@shared/contracts';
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
    const body = await parseJsonBody(request, BulkAttendanceSchema);
    const result = await getContainer().services.attendance.bulkMarkAttendance(ctx, body);
    return okResponse(result, requestId, 200);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
