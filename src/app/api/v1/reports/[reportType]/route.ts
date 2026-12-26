import { ReportQuerySchema, ReportTypeSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAnyPermission } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ reportType: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['reports:employee:read', 'reports:payroll:read'],
      { requestId, request },
    );
    const { reportType: rawType } = await context.params;
    const reportType = ReportTypeSchema.parse(rawType.toUpperCase());
    const { searchParams } = new URL(request.url);
    const query = ReportQuerySchema.parse({
      fromDate: searchParams.get('fromDate') || undefined,
      toDate: searchParams.get('toDate') || undefined,
      employeeId: searchParams.get('employeeId') || undefined,
      search: searchParams.get('search') || undefined,
      year: searchParams.get('year') || undefined,
      month: searchParams.get('month') || undefined,
      page: searchParams.get('page') ?? undefined,
      pageSize: searchParams.get('pageSize') ?? undefined,
    });
    const report = await getContainer().services.reporting.runReport(ctx, reportType, query);
    return okResponse(report, requestId, 200, {
      page: report.page,
      pageSize: report.pageSize,
      totalItems: report.totalItems,
      totalPages: report.totalPages,
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
