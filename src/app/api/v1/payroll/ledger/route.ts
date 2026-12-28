import { getContainer } from '@infra/container';
import { hasAnyPermission } from '@shared/kernel';
import {
  errorResponse,
  getRequestId,
  okResponse,
  requireAuthenticatedUser,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const requestedEmployeeId = searchParams.get('employeeId') ?? undefined;
    const statusParam = (searchParams.get('status') ?? 'ALL').toUpperCase() as
      | 'ALL'
      | 'PENDING'
      | 'PARTIAL'
      | 'PAID'
      | 'OVERDUE';
    const search = searchParams.get('search') ?? undefined;

    const canManageOrReadAll = hasAnyPermission(ctx, [
      'payroll:read_all',
      'payroll:payments:manage',
      'reports:payroll:read',
    ]);

    const container = getContainer();

    if (requestedEmployeeId || !canManageOrReadAll) {
      const targetEmployeeId = requestedEmployeeId ?? ctx.employeeId ?? '';
      const ledger = await container.services.payroll.getEmployeeSalaryLedger(
        ctx,
        targetEmployeeId,
      );
      return okResponse(ledger, requestId);
    }

    const overview = await container.services.payroll.getSalaryLedgerOverview(ctx, {
      status: ['ALL', 'PENDING', 'PARTIAL', 'PAID', 'OVERDUE'].includes(statusParam)
        ? statusParam
        : 'ALL',
      search,
    });
    return okResponse(overview, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
