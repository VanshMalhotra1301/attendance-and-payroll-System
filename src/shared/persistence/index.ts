import type { OrgContext } from '@shared/kernel';

export interface PaginationParams {
  readonly page: number;
  readonly pageSize: number;
  readonly sortBy?: string;
  readonly sortOrder?: 'asc' | 'desc';
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly totalItems: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
}

export interface UnitOfWork {
  runInTransaction<T>(fn: (tx: TransactionScope) => Promise<T>): Promise<T>;
  runInOrgTransaction<T>(ctx: OrgContext, fn: (tx: TransactionScope) => Promise<T>): Promise<T>;
}

/** Opaque transaction handle carried into repository mutations inside a UoW. */
export interface TransactionScope {
  readonly txId: string;
}

export function buildPaginatedResult<T>(
  items: readonly T[],
  totalItems: number,
  page: number,
  pageSize: number,
): PaginatedResult<T> {
  const safeSize = Math.max(1, pageSize);
  return {
    items,
    totalItems,
    page,
    pageSize: safeSize,
    totalPages: Math.max(1, Math.ceil(totalItems / safeSize)),
  };
}
