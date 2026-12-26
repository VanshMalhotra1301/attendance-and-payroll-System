import { LeaveBalanceQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const query = LeaveBalanceQuerySchema.parse({
      employeeId: searchParams.get('employeeId') ?? undefined,
      leaveYear: searchParams.get('leaveYear') ?? undefined,
    });
    const balances = await getContainer().services.leave.listBalances(
      ctx,
      query.employeeId,
      query.leaveYear,
    );
    return okResponse(balances, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
