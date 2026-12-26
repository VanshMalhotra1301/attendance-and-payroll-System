import { SendAttendanceRemindersSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAnyPermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['employee:manage', 'attendance:manage', 'org:settings:write'],
      { requestId, request },
    );
    const body = await parseJsonBody(request, SendAttendanceRemindersSchema);
    const res = await getContainer().services.notification.sendAttendanceReminders(ctx, body);
    return okResponse(res, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
