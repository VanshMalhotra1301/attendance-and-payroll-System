export type AdapterMode = 'memory' | 'prisma';

export interface RuntimeConfig {
  readonly adapterMode: AdapterMode;
  readonly sessionCookieName: string;
  readonly sessionTtlSeconds: number;
  readonly sessionSigningSecret: string;
  readonly isProduction: boolean;
  readonly mockAuthAllowed: boolean;
}

const DEV_EPHEMERAL_FALLBACK = 'dev-only-mock-session-secret-replace-before-production-0001';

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

export function getRuntimeConfig(): RuntimeConfig {
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production' ||
    process.env.APP_ENV === 'production';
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

  const envSecret = process.env.SESSION_SIGNING_SECRET;
  if (isProduction && (!envSecret || envSecret.length < 32) && !isNextBuildPhase) {
    throw new Error(
      'SECURITY_VIOLATION: SESSION_SIGNING_SECRET (>= 32 chars) is required in production.',
    );
  }

  return {
    adapterMode,
    sessionCookieName: isProduction ? '__Host-ap_session' : 'ap_session',
    sessionTtlSeconds: 60 * 60 * 24 * 7,
    sessionSigningSecret: envSecret || DEV_EPHEMERAL_FALLBACK,
    isProduction,
    mockAuthAllowed,
  };
}
