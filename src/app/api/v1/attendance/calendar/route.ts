import { MonthlyCalendarQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const query = MonthlyCalendarQuerySchema.parse({
      employeeId: searchParams.get('employeeId') ?? undefined,
      year: searchParams.get('year') ?? new Date().getUTCFullYear(),
      month: searchParams.get('month') ?? new Date().getUTCMonth() + 1,
    });
    const calendar = await getContainer().services.attendance.getMonthlyCalendar(ctx, query);
    return okResponse(calendar, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
