import { NextResponse, type NextRequest } from 'next/server';
import { getSessionSecurityConfig } from '@infra/config/runtime';
import { verifySessionToken } from '@infra/security/session-token';

const PUBLIC_PATHS = new Set([
  '/',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/accept-invite',
  '/invite',
  '/setup',
  '/manifest.webmanifest',
  '/api/v1/health',
  '/api/v1/auth/setup',
  '/api/v1/auth/login',
  '/api/v1/auth/mfa/verify-login',
  '/api/v1/auth/logout',
  '/api/v1/auth/tab-close',
  '/api/v1/auth/password-reset/request',
  '/api/v1/auth/password-reset/confirm',
  '/api/v1/auth/invites/preview',
  '/api/v1/auth/invites/accept',
]);

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  if (pathname.startsWith('/_next/') || pathname.startsWith('/icons/') || pathname === '/favicon.ico') {
    return true;
  }
  return false;
}

function applySecurityHeaders(response: NextResponse, noStore: boolean): NextResponse {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (noStore) {
    response.headers.set(
      'Cache-Control',
      'private, no-store, no-cache, must-revalidate, max-age=0',
    );
    response.headers.set('Pragma', 'no-cache');
    response.headers.set('Vary', 'Cookie');
  }
  return response;
}

function absoluteRedirect(
  request: NextRequest,
  pathname: string,
  searchParams?: Record<string, string>,
): NextResponse {
  const rawHost =
    request.headers.get('x-forwarded-host') ??
    request.headers.get('host') ??
    request.nextUrl.host;
  const host = rawHost.split(',')[0]?.trim() || request.nextUrl.host;
  const rawProto =
    request.headers.get('x-forwarded-proto') ??
    request.nextUrl.protocol.replace(/:$/, '');
  const proto = rawProto.split(',')[0]?.trim() || 'https';
  const url = new URL(`${proto}://${host}${pathname}`);
  if (searchParams) {
    for (const [k, v] of Object.entries(searchParams)) {
      url.searchParams.set(k, v);
    }
  }
  return applySecurityHeaders(NextResponse.redirect(url), true);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const config = getSessionSecurityConfig();
  const isApi = pathname.startsWith('/api/');
  const isProtectedPortal =
    pathname.startsWith('/admin') ||
    pathname.startsWith('/employee') ||
    pathname.startsWith('/account');
  const isAuthPage =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/setup' ||
    pathname === '/accept-invite' ||
    pathname === '/invite';
  const noStore = isApi || isProtectedPortal || isAuthPage;

  const rawToken = request.cookies.get(config.sessionCookieName)?.value;
  const claims = rawToken
    ? await verifySessionToken(rawToken, config.sessionSigningSecret)
    : null;

  if (pathname === '/') {
    if (!claims) {
      return absoluteRedirect(request, '/login');
    }
    // Authenticated token still routes through Server Component so tab-bound verification applies cleanly
    return applySecurityHeaders(NextResponse.next(), true);
  }

  if (isPublicPath(pathname)) {
    return applySecurityHeaders(NextResponse.next(), noStore);
  }

  if (!claims) {
    if (isApi) {
      return applySecurityHeaders(
        NextResponse.json(
          {
            ok: false,
            error: {
              code: 'UNAUTHORIZED',
              message: 'Authentication required. Please sign in.',
            },
          },
          { status: 401 },
        ),
        true,
      );
    }
    return absoluteRedirect(request, '/login', { next: pathname });
  }

  if (pathname.startsWith('/admin') && claims.role === 'EMPLOYEE') {
    return absoluteRedirect(request, '/employee', { error: 'forbidden' });
  }

  return applySecurityHeaders(NextResponse.next(), noStore);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
