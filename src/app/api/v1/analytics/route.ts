import { AnalyticsQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAnyPermission } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['reports:employee:read', 'reports:payroll:read', 'attendance:read_all', 'payroll:read_all'],
      { requestId, request },
    );
    const { searchParams } = new URL(request.url);
    const query = AnalyticsQuerySchema.parse({
      year: searchParams.get('year') ?? undefined,
      month: searchParams.get('month') ?? undefined,
      asOfDate: searchParams.get('asOfDate') ?? undefined,
    });
    const analytics = await getContainer().services.reporting.getAdminAnalytics(ctx, query);
    return okResponse(analytics, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
