import { AppError } from '@shared/kernel/errors';

export interface RateLimitPolicy {
  readonly keyPrefix: string;
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitCheckResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAtEpochSeconds: number;
  readonly retryAfterSeconds: number;
}

/**
 * In-memory sliding-window rate limiter designed behind a deterministic interface
 * so production deployments can swap in Redis/Upstash INCR+EXPIRE without changing routes.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  consume(
    key: string,
    policy: RateLimitPolicy,
    nowMs = Date.now(),
  ): RateLimitCheckResult {
    const bucketKey = `${policy.keyPrefix}:${key}`;
    const cutoff = nowMs - policy.windowMs;
    const prev = this.buckets.get(bucketKey) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= policy.limit) {
      const oldest = recent[0] ?? nowMs;
      const retryMs = Math.max(1000, oldest + policy.windowMs - nowMs);
      this.buckets.set(bucketKey, recent);
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        resetAtEpochSeconds: Math.ceil((oldest + policy.windowMs) / 1000),
        retryAfterSeconds: Math.ceil(retryMs / 1000),
      };
    }

    recent.push(nowMs);
    this.buckets.set(bucketKey, recent);
    const oldest = recent[0] ?? nowMs;
    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - recent.length),
      resetAtEpochSeconds: Math.ceil((oldest + policy.windowMs) / 1000),
      retryAfterSeconds: 0,
    };
  }

  assertAllowed(key: string, policy: RateLimitPolicy, nowMs = Date.now()): RateLimitCheckResult {
    const res = this.consume(key, policy, nowMs);
    if (!res.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        `Rate limit exceeded. Retry in ${res.retryAfterSeconds}s.`,
      );
    }
    return res;
  }

  reset(prefix?: string): void {
    if (!prefix) {
      this.buckets.clear();
      return;
    }
    for (const k of this.buckets.keys()) {
      if (k.startsWith(`${prefix}:`)) {
        this.buckets.delete(k);
      }
    }
  }
}

export const RATE_LIMIT_POLICIES = {
  authLogin: { keyPrefix: 'auth_login', limit: 15, windowMs: 60_000 },
  authMfaVerify: { keyPrefix: 'auth_mfa', limit: 12, windowMs: 60_000 },
  authBootstrap: { keyPrefix: 'auth_bootstrap', limit: 5, windowMs: 15 * 60_000 },
  authReset: { keyPrefix: 'auth_reset', limit: 10, windowMs: 15 * 60_000 },
  passwordChange: { keyPrefix: 'pw_change', limit: 10, windowMs: 15 * 60_000 },
  inviteAccept: { keyPrefix: 'invite_accept', limit: 15, windowMs: 15 * 60_000 },
  reportExport: { keyPrefix: 'report_export', limit: 30, windowMs: 60_000 },
  fileUpload: { keyPrefix: 'file_upload', limit: 30, windowMs: 60_000 },
  apiMutation: { keyPrefix: 'api_mutation', limit: 120, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitPolicy>;
