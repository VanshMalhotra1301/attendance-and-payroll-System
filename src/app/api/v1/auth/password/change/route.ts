import { ChangeOwnPasswordSchema } from '@shared/contracts';
import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
  requireAuthenticatedUser,
} from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.passwordChange,
      session.userId,
    );
    const body = await parseJsonBody(request, ChangeOwnPasswordSchema);
    const config = getRuntimeConfig();

    const result = await getContainer().services.auth.changeOwnPassword(
      session.ctx,
      session.sessionId,
      body,
      {
        ipAddress: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip'),
        userAgent: request.headers.get('user-agent'),
      },
    );

    const response = okResponse(
      { changed: true, actor: result.actor },
      requestId,
      200,
      undefined,
      rateHeaders,
    );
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
