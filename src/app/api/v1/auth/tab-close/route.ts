import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse } from '@/server/http';

export const runtime = 'nodejs';

function parseCookieValue(cookieHeader: string | null, cookieName: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === cookieName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const config = getRuntimeConfig();
    const rawToken = parseCookieValue(
      request.headers.get('cookie'),
      config.sessionCookieName,
    );

    let tabToken: string | undefined;
    try {
      const text = await request.text();
      if (text) {
        const parsed = JSON.parse(text) as { tabToken?: unknown };
        if (typeof parsed.tabToken === 'string') {
          tabToken = parsed.tabToken;
        }
      }
    } catch {
      // Ignore malformed beacon payload
    }

    const marked = await getContainer().services.auth.markTabClosing(rawToken, tabToken);
    return okResponse({ closing: marked }, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
