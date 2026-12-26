import { CreatePayrollPolicySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  requireAnyPermission,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAnyPermission(
      ['payroll:manage', 'payroll:read_all', 'org:settings:read'],
      { requestId, request },
    );
    const policies = await getContainer().services.payroll.listPolicies(ctx);
    return okResponse(policies, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('payroll:manage', { requestId, request });
    const body = await parseJsonBody(request, CreatePayrollPolicySchema);
    const created = await getContainer().services.payroll.createPolicy(ctx, body);
    return okResponse(created, requestId, 201);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
