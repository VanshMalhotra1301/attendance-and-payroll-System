export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TENANT_SUSPENDED'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'BUSINESS_RULE_VIOLATION'
  | 'CONFLICT'
  | 'CONCURRENT_MODIFICATION'
  | 'PAYROLL_PERIOD_LOCKED'
  | 'INSUFFICIENT_LEAVE_BALANCE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface ErrorDetail {
  readonly field?: string;
  readonly issue: string;
}

export class AppError extends Error {
  public readonly __isAppError = true as const;
  public readonly code: ErrorCode;
  public readonly httpStatus: number;
  public readonly details?: readonly ErrorDetail[];

  constructor(
    code: ErrorCode,
    message: string,
    httpStatus?: number,
    details?: readonly ErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus ?? mapCodeToHttpStatus(code);
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  if (error instanceof AppError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as Partial<AppError>;
  return candidate.__isAppError === true && typeof candidate.code === 'string' && typeof candidate.httpStatus === 'number';
}

export function mapCodeToHttpStatus(code: ErrorCode): number {
  switch (code) {
    case 'UNAUTHORIZED':
      return 401;
    case 'FORBIDDEN':
    case 'TENANT_SUSPENDED':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'VALIDATION_ERROR':
    case 'BUSINESS_RULE_VIOLATION':
      return 422;
    case 'CONFLICT':
    case 'CONCURRENT_MODIFICATION':
    case 'PAYROLL_PERIOD_LOCKED':
    case 'INSUFFICIENT_LEAVE_BALANCE':
    case 'IDEMPOTENCY_CONFLICT':
      return 409;
    case 'RATE_LIMITED':
      return 429;
    case 'INTERNAL_ERROR':
      return 500;
  }
}
