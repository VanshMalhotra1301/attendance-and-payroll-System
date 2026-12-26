import type { NextResponse } from 'next/server';
import type { SessionSecurityConfig } from '@infra/config/runtime';

export function setSessionCookie(
  response: NextResponse,
  signedToken: string,
  expiresAt: Date,
  config: Pick<SessionSecurityConfig, 'sessionCookieName' | 'isProduction'>,
): void {
  response.cookies.set(config.sessionCookieName, signedToken, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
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
