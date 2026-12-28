import type { NextResponse } from 'next/server';
import type { SessionSecurityConfig } from '@infra/config/runtime';

export function setSessionCookie(
  response: NextResponse,
  signedToken: string,
  config: Pick<SessionSecurityConfig, 'sessionCookieName' | 'isProduction'>,
): void {
  // Strict HTTP-only browser session cookie: omit Max-Age and Expires so credentials never persist across browser restarts.
  response.cookies.set(config.sessionCookieName, signedToken, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
  });
}

export function clearSessionCookie(
  response: NextResponse,
  config: Pick<SessionSecurityConfig, 'sessionCookieName' | 'isProduction'>,
): void {
  response.cookies.set(config.sessionCookieName, '', {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}
