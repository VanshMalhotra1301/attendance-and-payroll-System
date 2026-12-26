import { Prisma } from '@prisma/client';
import { AppError, type LocalDateString } from '@shared/kernel';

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

export function mapPrismaConflictError(error: unknown, fallbackMessage: string): never {
  if (error instanceof AppError) {
    throw error;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new AppError('CONFLICT', fallbackMessage);
  }
  throw error;
}
