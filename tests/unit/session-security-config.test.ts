import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { getRuntimeConfig, getSessionSecurityConfig } from '@infra/config/runtime';
import { signSessionToken } from '@infra/security/session-token';
import { clearSessionCookie, setSessionCookie } from '@/server/auth/cookies';
import { middleware } from '@/middleware';

describe('Session Security Configuration & Middleware Env Validation', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  it('rejects missing or < 32 character SESSION_SIGNING_SECRET in production for both middleware and Node runtime', () => {
    const env = process.env as Record<string, string | undefined>;
    env.NODE_ENV = 'production';
    env.ADAPTER_MODE = 'prisma';
    env.DATABASE_URL = 'postgresql://postgres:pass@localhost:5432/postgres';
    delete env.NEXT_PHASE;
    delete env.SESSION_SIGNING_SECRET;

    expect(() => getSessionSecurityConfig()).toThrow(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );
    expect(() => getRuntimeConfig()).toThrow(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );

    env.SESSION_SIGNING_SECRET = 'too-short-secret-value';
    expect(() => getSessionSecurityConfig()).toThrow(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );

    env.SESSION_SIGNING_SECRET = '                                    ';
    expect(() => getSessionSecurityConfig()).toThrow(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );
  });

  it('allows middleware session config in production without requiring DATABASE_URL at the Edge', async () => {
    const env = process.env as Record<string, string | undefined>;
    const prodSecret = randomBytes(32).toString('hex');
    env.NODE_ENV = 'production';
    env.VERCEL_ENV = 'production';
    env.ADAPTER_MODE = 'prisma';
    env.SESSION_SIGNING_SECRET = prodSecret;
    delete env.NEXT_PHASE;
    delete env.DATABASE_URL;

    // Middleware config succeeds cleanly with SESSION_SIGNING_SECRET even without DATABASE_URL
    const mwConfig = getSessionSecurityConfig();
    expect(mwConfig.isProduction).toBe(true);
    expect(mwConfig.sessionCookieName).toBe('__Host-ap_session');
    expect(mwConfig.sessionSigningSecret).toBe(prodSecret);

    // Node runtime config still enforces DATABASE_URL when ADAPTER_MODE=prisma
    expect(() => getRuntimeConfig()).toThrow(/DATABASE_URL is required/);

    // Verify Edge middleware accepts and routes a valid session token signed with the same secret
    const now = Math.floor(Date.now() / 1000);
    const token = await signSessionToken(
      {
        sid: 'sess_prod_1',
        sub: 'user_prod_1',
        role: 'OWNER',
        ver: 1,
        tid: 'tab_hash_prod_1',
        iat: now,
        exp: now + 3600,
      },
      prodSecret,
    );

    const unauthRes = await middleware(new NextRequest('https://app.example.com/'));
    expect(unauthRes.status).toBe(307);
    expect(unauthRes.headers.get('location')).toBe('https://app.example.com/login');

    const authReq = new NextRequest('https://app.example.com/admin', {
      headers: { cookie: `__Host-ap_session=${token}` },
    });
    const authRes = await middleware(authReq);
    expect(authRes.status).toBe(200);
  });

  it('rejects short secrets even outside production and generates non-hardcoded CSPRNG dev secrets when unset', () => {
    const env = process.env as Record<string, string | undefined>;
    env.NODE_ENV = 'development';
    delete env.VERCEL_ENV;
    delete env.APP_ENV;

    env.SESSION_SIGNING_SECRET = 'short-dev-secret';
    expect(() => getSessionSecurityConfig()).toThrow(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required when configured.',
    );

    delete env.SESSION_SIGNING_SECRET;
    const devConfig = getSessionSecurityConfig();
    expect(devConfig.isProduction).toBe(false);
    expect(devConfig.sessionCookieName).toBe('ap_session');
    expect(devConfig.sessionSigningSecret.length).toBeGreaterThanOrEqual(64);
    expect(devConfig.sessionSigningSecret).not.toContain('dev-only-mock');
  });

  it('rejects middleware requests cleanly in production when SESSION_SIGNING_SECRET is missing', async () => {
    const env = process.env as Record<string, string | undefined>;
    env.NODE_ENV = 'production';
    delete env.NEXT_PHASE;
    delete env.SESSION_SIGNING_SECRET;

    await expect(middleware(new NextRequest('https://app.example.com/admin'))).rejects.toThrow(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );
  });

  it('sets and clears __Host-ap_session with Secure attribute and avoids stateless /login redirect loops', async () => {
    const env = process.env as Record<string, string | undefined>;
    const prodSecret = randomBytes(32).toString('hex');
    env.NODE_ENV = 'production';
    env.VERCEL_ENV = 'production';
    env.SESSION_SIGNING_SECRET = prodSecret;
    delete env.NEXT_PHASE;

    const cfg = getSessionSecurityConfig();
    const res = NextResponse.json({ ok: true });
    setSessionCookie(res, 'tok', cfg);
    const setCookieHeader = res.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('__Host-ap_session=tok');
    expect(setCookieHeader).toContain('Secure');
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).not.toContain('Max-Age=');
    expect(setCookieHeader).not.toContain('Expires=');

    const logoutRes = NextResponse.json({ ok: true });
    clearSessionCookie(logoutRes, cfg);
    const clearedHeader = logoutRes.headers.get('set-cookie') ?? '';
    expect(clearedHeader).toContain('__Host-ap_session=');
    expect(clearedHeader).toContain('Max-Age=0');
    expect(clearedHeader).toContain('Secure');
    expect(clearedHeader).toContain('Path=/');

    const now = Math.floor(Date.now() / 1000);
    const token = await signSessionToken(
      {
        sid: 'revoked_sid',
        sub: 'u1',
        role: 'OWNER',
        ver: 1,
        tid: 'tab_hash_revoked_1',
        iat: now,
        exp: now + 3600,
      },
      prodSecret,
    );
    // /login does not blindly bounce based on JWT alone (prevents loop when DB session is revoked)
    const loginRes = await middleware(
      new NextRequest('https://app.example.com/login', {
        headers: {
          cookie: `__Host-ap_session=${token}`,
          'x-forwarded-host': 'app.example.com',
          'x-forwarded-proto': 'https, http',
        },
      }),
    );
    expect(loginRes.status).toBe(200);
  });
});
