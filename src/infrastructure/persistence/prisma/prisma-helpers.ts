import { Prisma } from '@prisma/client';
import { AppError, type LocalDateString } from '@shared/kernel';
import type { PaginationParams } from '@shared/persistence';

export function toUtcDate(localDate: LocalDateString): Date {
  return new Date(`${localDate}T00:00:00.000Z`);
}

export function toUtcDateOrNull(localDate: LocalDateString | null | undefined): Date | null {
  return localDate ? toUtcDate(localDate) : null;
}

export function fromUtcDate(date: Date): LocalDateString {
  return date.toISOString().slice(0, 10) as LocalDateString;
}

export function fromUtcDateOrNull(date: Date | null | undefined): LocalDateString | null {
  return date ? fromUtcDate(date) : null;
}

export function toJsonSafe<T>(value: T): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item)),
  ) as Prisma.InputJsonValue;
}

export function toNullableJsonSafe(
  value: unknown | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value === null || value === undefined) {
    return Prisma.DbNull;
  }
  return toJsonSafe(value);
}

/** Convert integer minor units (paise/cents) into an exact 2-decimal string for PostgreSQL DECIMAL(14,2). */
export function minorToDecimalString(minor: bigint | number): string {
  const value = typeof minor === 'bigint' ? minor : BigInt(Math.round(minor));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const frac = String(abs % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

/** Convert half-day count (e.g. 51 = 25.5 days) into an exact 2-decimal string for PostgreSQL DECIMAL(6,2). */
export function halfDaysToDecimalString(halfDays: number): string {
  const negative = halfDays < 0;
  const abs = Math.abs(Math.round(halfDays));
  const whole = Math.floor(abs / 2);
  const frac = abs % 2 === 1 ? '50' : '00';
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function mapPrismaConflictError(error: unknown, fallbackMessage: string): never {
  if (error instanceof AppError) {
    throw error;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new AppError('CONFLICT', fallbackMessage);
  }
  throw error;
}

export async function fetchPaginatedRows<T>(
  pagination: PaginationParams,
  fetchRows: (skip: number, take: number) => Promise<T[]>,
  countRows: () => Promise<number>,
): Promise<{ rows: T[]; total: number }> {
  const skip = (pagination.page - 1) * pagination.pageSize;
  if (pagination.page > 1) {
    const [rows, total] = await Promise.all([
      fetchRows(skip, pagination.pageSize),
      countRows(),
    ]);
    return { rows, total };
  }
  const rows = await fetchRows(skip, pagination.pageSize);
  const total = rows.length < pagination.pageSize ? rows.length : await countRows();
  return { rows, total };
}
