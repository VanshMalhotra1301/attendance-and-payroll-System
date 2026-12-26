import { ExportFormatSchema, ReportQuerySchema, ReportTypeSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  binaryResponse,
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  RATE_LIMIT_POLICIES,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ reportType: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('reports:export', { requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.reportExport,
      ctx.actorUserId,
    );
    const { reportType: rawType } = await context.params;
    const reportType = ReportTypeSchema.parse(rawType.toUpperCase());
    const { searchParams } = new URL(request.url);
    const format = ExportFormatSchema.parse((searchParams.get('format') ?? 'csv').toLowerCase());
    const query = ReportQuerySchema.parse({
      fromDate: searchParams.get('fromDate') || undefined,
      toDate: searchParams.get('toDate') || undefined,
      employeeId: searchParams.get('employeeId') || undefined,
      search: searchParams.get('search') || undefined,
      year: searchParams.get('year') || undefined,
      month: searchParams.get('month') || undefined,
      page: 1,
      pageSize: 100,
    });

    const exported = await getContainer().services.reporting.exportReport(
      ctx,
      reportType,
      format,
      query,
    );

    return binaryResponse(exported.bytes, exported.contentType, exported.filename, requestId, {
      ...rateHeaders,
      'X-Report-Row-Count': String(exported.rowCount),
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
