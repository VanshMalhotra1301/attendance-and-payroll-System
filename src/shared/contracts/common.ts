import { z } from 'zod';

export const UuidSchema = z.string().uuid();
export const LocalDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date');
export const CurrencyCodeSchema = z.string().trim().length(3).transform((v) => v.toUpperCase());

/** Money amounts cross JSON as safe integers (minor units) to avoid floating-point drift. */
export const MoneyMinorSchema = z.number().int();
export const NonNegativeMoneyMinorSchema = z.number().int().min(0);
export const BasisPointsSchema = z.number().int().min(0).max(100000);

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.string().trim().max(64).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface ApiSuccessEnvelope<T> {
  data: T;
  meta: {
    requestId: string;
    pagination?: PaginationMeta;
  };
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Array<{ field?: string; issue: string }>;
    requestId: string;
  };
}
