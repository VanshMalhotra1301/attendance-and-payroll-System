export type AdapterMode = 'memory' | 'prisma';

export interface SessionSecurityConfig {
  readonly sessionCookieName: string;
  readonly sessionTtlSeconds: number;
  readonly sessionSigningSecret: string;
  readonly isProduction: boolean;
}

export interface RuntimeConfig extends SessionSecurityConfig {
  readonly adapterMode: AdapterMode;
  readonly mockAuthAllowed: boolean;
}

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

const globalForDevSessionSecret = globalThis as typeof globalThis & {
  __bhawaniDevEphemeralSecret?: string;
};

function createEphemeralDevSecret(): string {
  if (!globalForDevSessionSecret.__bhawaniDevEphemeralSecret) {
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    globalForDevSessionSecret.__bhawaniDevEphemeralSecret = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
  }
  return globalForDevSessionSecret.__bhawaniDevEphemeralSecret;
}

function resolveIsProduction(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production' ||
    process.env.APP_ENV === 'production'
  );
}

/**
 * Demo/Mock auth is strictly restricted to non-production development & test environments.
 * Even if someone sets ENABLE_DEMO_MODE=true or DEMO_MODE=true in production, this returns false.
 */
export function isDemoModeAllowed(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  if (process.env.VERCEL_ENV === 'production') return false;
  if (process.env.APP_ENV === 'production') return false;
  if (process.env.DISABLE_MOCK_AUTH === 'true') return false;
  return process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
}

export function assertMockAuthAllowed(): void {
  if (!isDemoModeAllowed()) {
    throw new Error(
      'SECURITY_VIOLATION: MockAuthService and demo mode cannot be enabled in production.',
    );
  }
}

/**
 * Edge Middleware & Node.js shared session-signing configuration.
 * Reads SESSION_SIGNING_SECRET strictly from server-side environment without requiring database env vars.
 */
export function getSessionSecurityConfig(): SessionSecurityConfig {
  const isProduction = resolveIsProduction();
  const isNextBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
  const rawSecret = process.env.SESSION_SIGNING_SECRET;
  const envSecret = typeof rawSecret === 'string' ? rawSecret.trim() : undefined;

  if (isProduction && (!envSecret || envSecret.length < 32) && !isNextBuildPhase) {
    throw new Error(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );
  }

  if (envSecret && envSecret.length < 32) {
    throw new Error(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required when configured.',
    );
  }

  const sessionSigningSecret = envSecret || createEphemeralDevSecret();

  return {
    sessionCookieName: isProduction ? '__Host-ap_session' : 'ap_session',
    sessionTtlSeconds: SESSION_TTL_SECONDS,
    sessionSigningSecret,
    isProduction,
  };
}

export function getRuntimeConfig(): RuntimeConfig {
  const sessionConfig = getSessionSecurityConfig();
  const isProduction = sessionConfig.isProduction;
  const mockAuthAllowed = isDemoModeAllowed();
  const isNextBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';

  const rawMode = process.env.ADAPTER_MODE;
  let adapterMode: AdapterMode;

  if (rawMode === 'memory' || rawMode === 'prisma') {
    adapterMode = rawMode;
  } else if (rawMode !== undefined && rawMode !== '') {
    throw new Error(`Unsupported ADAPTER_MODE="${rawMode}". Expected "prisma" or "memory".`);
  } else if (isProduction) {
    adapterMode = 'prisma';
  } else if (process.env.NODE_ENV === 'test') {
    adapterMode = 'memory';
  } else {
    adapterMode = process.env.DATABASE_URL ? 'prisma' : 'memory';
  }

  if (isProduction && adapterMode === 'memory') {
    throw new Error(
      'SECURITY_VIOLATION: In-memory mock persistence cannot be enabled in production.',
    );
  }

  if (adapterMode === 'prisma' && !process.env.DATABASE_URL && !isNextBuildPhase) {
    throw new Error('DATABASE_URL is required when running in Prisma/Supabase mode.');
  }

  return {
    adapterMode,
    sessionCookieName: sessionConfig.sessionCookieName,
    sessionTtlSeconds: sessionConfig.sessionTtlSeconds,
    sessionSigningSecret: sessionConfig.sessionSigningSecret,
    isProduction,
    mockAuthAllowed,
  };
}
