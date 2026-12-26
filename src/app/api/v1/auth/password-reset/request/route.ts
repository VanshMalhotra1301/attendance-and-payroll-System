import { RequestPasswordResetSchema } from '@shared/contracts';
import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  extractClientKey,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const body = await parseJsonBody(request, RequestPasswordResetSchema);
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.authReset,
      extractClientKey(request, body.email),
    );
    const result = await getContainer().services.auth.requestPasswordReset(body.email, requestId);
    const safeResult = getRuntimeConfig().mockAuthAllowed ? result : { accepted: true };
    return okResponse(safeResult, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
