import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer } from '@infra/container';
import { clearSessionCookie } from '@/server/auth/cookies';
import { errorResponse, getOptionalAuthenticatedUser, getRequestId, okResponse } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const config = getRuntimeConfig();
    const session = await getOptionalAuthenticatedUser({ requestId, request });
    if (session) {
      await getContainer().services.auth.logout(session.sessionId, {
        requestId,
        ipAddress: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip'),
      });
    }
    const response = okResponse({ loggedOut: true }, requestId);
    clearSessionCookie(response, config);
    return response;
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
