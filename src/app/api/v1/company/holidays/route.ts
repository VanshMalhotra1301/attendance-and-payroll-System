import { CreateHolidaySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAuthenticatedUser,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const yearParam = searchParams.get('year');
    const year = yearParam ? Number(yearParam) : undefined;
    const data = await getContainer().services.company.listHolidays(
      ctx,
      year && !Number.isNaN(year) ? year : undefined,
    );
    return okResponse(data, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('org:structure:manage', { requestId, request });
    const body = await parseJsonBody(request, CreateHolidaySchema);
    const holiday = await getContainer().services.company.createHoliday(ctx, body);
    return okResponse(holiday, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
