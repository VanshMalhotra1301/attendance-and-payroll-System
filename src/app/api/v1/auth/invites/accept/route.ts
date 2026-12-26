import { AcceptInviteRequestSchema } from '@shared/contracts';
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
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.inviteAccept,
      extractClientKey(request),
    );
    const body = await parseJsonBody(request, AcceptInviteRequestSchema);
    const config = getRuntimeConfig();
    const result = await getContainer().services.auth.acceptInvite(body, {
      ipAddress: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip'),
      userAgent: request.headers.get('user-agent'),
      requestId,
    });

    const response = okResponse({ actor: result.actor }, requestId, 200, undefined, rateHeaders);
    response.cookies.set(config.sessionCookieName, result.signedToken, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
      path: '/',
      expires: result.expiresAt,
    });
    return response;
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
