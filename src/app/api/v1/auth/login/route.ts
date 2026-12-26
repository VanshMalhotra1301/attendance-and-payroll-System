import { LoginRequestSchema } from '@shared/contracts';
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
    const body = await parseJsonBody(request, LoginRequestSchema);
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.authLogin,
      extractClientKey(request, body.email),
    );
    const config = getRuntimeConfig();
    const result = await getContainer().services.auth.authenticate(body, {
      ipAddress: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip'),
      userAgent: request.headers.get('user-agent'),
      requestId,
    });

    if (result.mfaRequired) {
      return okResponse(
        {
          mfaRequired: true,
          mfaChallengeToken: result.mfaChallengeToken,
          expiresAt: result.expiresAt.toISOString(),
        },
        requestId,
        200,
        undefined,
        rateHeaders,
      );
    }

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
