import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ZodError, type z, type ZodTypeAny } from 'zod';
import { AppError, isAppError } from '@shared/kernel';
import { redactSensitiveData } from '@shared/security/error-sanitizer';
import type { RateLimitCheckResult, RateLimitPolicy } from '@infra/security/rate-limiter';
import { enforceRateLimit, RATE_LIMIT_POLICIES } from './rate-limit';

export interface PaginationEnvelope {
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
}

export interface OkResponseOptions {
  readonly status?: number;
  readonly requestId?: string;
  readonly pagination?: PaginationEnvelope;
  readonly headers?: HeadersInit;
}

const PRIVATE_NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Vary: 'Cookie',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
} as const;

export function getRequestId(request?: Request): string {
  return request?.headers.get('x-request-id') ?? randomUUID();
}

export function buildRateLimitHeaders(rateLimit?: RateLimitCheckResult): Record<string, string> {
  if (!rateLimit) return {};
  return {
    'X-RateLimit-Limit': String(rateLimit.limit),
    'X-RateLimit-Remaining': String(rateLimit.remaining),
    'X-RateLimit-Reset': String(rateLimit.resetAtEpochSeconds),
  };
}

export function enforceApiRateLimit(
  request: Request,
  policy: RateLimitPolicy,
  subjectKey?: string,
): Record<string, string> {
  const result = enforceRateLimit(request, policy, subjectKey);
  return buildRateLimitHeaders(result);
}

export function okResponse<T>(
  data: T,
  requestIdOrOptions?: string | OkResponseOptions,
  statusArg?: number,
  paginationArg?: PaginationEnvelope,
  extraHeadersArg?: HeadersInit,
): NextResponse {
  const opts: OkResponseOptions =
    typeof requestIdOrOptions === 'string' || requestIdOrOptions === undefined
      ? {
          requestId: requestIdOrOptions,
          status: statusArg,
          pagination: paginationArg,
          headers: extraHeadersArg,
        }
      : requestIdOrOptions;

  const requestId = opts.requestId ?? randomUUID();
  const res = NextResponse.json(
    {
      ok: true,
      data,
      meta: {
        requestId,
        ...(opts.pagination ? { pagination: opts.pagination } : {}),
      },
    },
    { status: opts.status ?? 200 },
  );
  res.headers.set('x-request-id', requestId);
  for (const [k, v] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
    res.headers.set(k, v);
  }
  if (opts.headers) {
    const extra = new Headers(opts.headers);
    extra.forEach((value, key) => res.headers.set(key, value));
  }
  return res;
}

export function binaryResponse(
  bytes: Uint8Array,
  contentType: string,
  filename: string,
  requestId: string,
  extraHeaders?: HeadersInit,
): NextResponse {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const body = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', contentType);
  headers.set('Content-Disposition', `attachment; filename="${safeName}"`);
  headers.set('x-request-id', requestId);
  for (const [k, v] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
    headers.set(k, v);
  }
  return new NextResponse(body, {
    status: 200,
    headers,
  });
}

export function errorResponse(
  err: unknown,
  requestId: string = randomUUID(),
): NextResponse {
  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      field: issue.path.join('.') || undefined,
      issue: issue.message,
    }));
    const res = NextResponse.json(
      {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request payload failed schema validation.',
          details,
        },
        meta: { requestId },
      },
      { status: 422 },
    );
    res.headers.set('x-request-id', requestId);
    for (const [k, v] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
      res.headers.set(k, v);
    }
    return res;
  }

  if (isAppError(err)) {
    const res = NextResponse.json(
      {
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          details: err.details ? redactSensitiveData(err.details) : undefined,
        },
        meta: { requestId },
      },
      { status: err.httpStatus },
    );
    res.headers.set('x-request-id', requestId);
    for (const [k, v] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
      res.headers.set(k, v);
    }
    if (err.code === 'RATE_LIMITED') {
      const match = err.message.match(/(\d+)s/);
      if (match?.[1]) {
        res.headers.set('Retry-After', match[1]);
      }
    }
    return res;
  }

  const sanitizedErr =
    err instanceof Error
      ? { name: err.name, message: String(redactSensitiveData(err.message)) }
      : redactSensitiveData(err);
  console.error(`[API_ERROR:${requestId}]`, sanitizedErr);

  const res = NextResponse.json(
    {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred. Please contact your system administrator.',
      },
      meta: { requestId },
    },
    { status: 500 },
  );
  res.headers.set('x-request-id', requestId);
  for (const [k, v] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
    res.headers.set(k, v);
  }
  return res;
}

export async function parseJsonBody<S extends ZodTypeAny>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Malformed or empty JSON request body.');
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw parsed.error;
  }
  return parsed.data as z.output<S>;
}

export {
  extractRequestIp,
  getOptionalAuthenticatedUser,
  requireAnyPermission,
  requireAuthenticatedUser,
  requireEmployeeAccess,
  requireManagementAccess,
  requirePermission,
} from './auth/guards';
export { extractClientKey } from './rate-limit';
export { RATE_LIMIT_POLICIES };
