import {
  RATE_LIMIT_POLICIES,
  SlidingWindowRateLimiter,
  type RateLimitCheckResult,
  type RateLimitPolicy,
} from '@infra/security/rate-limiter';

const globalForRateLimiter = globalThis as typeof globalThis & {
  __bhawaniRateLimiter?: SlidingWindowRateLimiter;
};

export function getRateLimiter(): SlidingWindowRateLimiter {
  if (!globalForRateLimiter.__bhawaniRateLimiter) {
    globalForRateLimiter.__bhawaniRateLimiter = new SlidingWindowRateLimiter();
  }
  return globalForRateLimiter.__bhawaniRateLimiter;
}

export function resetRateLimiterForTests(prefix?: string): void {
  getRateLimiter().reset(prefix);
}

export function extractClientKey(request: Request, suffix?: string): string {
  const fwd = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  const ip = fwd || realIp || 'local';
  return suffix ? `${ip}:${suffix}` : ip;
}

export function enforceRateLimit(
  request: Request,
  policy: RateLimitPolicy,
  subjectKey?: string,
): RateLimitCheckResult {
  const key = subjectKey ?? extractClientKey(request);
  return getRateLimiter().assertAllowed(key, policy);
}

export { RATE_LIMIT_POLICIES };
