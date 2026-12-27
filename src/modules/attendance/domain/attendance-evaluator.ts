import { AppError, asLocalDate, type LocalDateString } from '@shared/kernel';
import type { AttendanceStatus, PunchType } from './attendance';

const DATE_PARTS_CACHE = new Map<string, Intl.DateTimeFormat>();

function getDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = DATE_PARTS_CACHE.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    DATE_PARTS_CACHE.set(timeZone, fmt);
  }
  return fmt;
}

/** Convert a UTC instant into a YYYY-MM-DD local calendar date in the organisation's timezone (Asia/Kolkata). */
export function toLocalDateInTimezone(utcDate: Date, timeZone: string): LocalDateString {
  const parts = getDateFormatter(timeZone).formatToParts(utcDate);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new AppError('INTERNAL_ERROR', `Failed to convert instant to timezone "${timeZone}".`);
  }
  return asLocalDate(`${year}-${month}-${day}`);
}

export function parseLocalDateParts(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new AppError('VALIDATION_ERROR', `Invalid date "${dateStr}". Expected YYYY-MM-DD.`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function addDaysToLocalDate(dateStr: LocalDateString, deltaDays: number): LocalDateString {
  const { year, month, day } = parseLocalDateParts(dateStr);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return asLocalDate(`${y}-${m}-${d}`);
}

/** Difference in whole calendar days: (b - a). */
export function diffLocalDays(a: LocalDateString, b: LocalDateString): number {
  const pa = parseLocalDateParts(a);
  const pb = parseLocalDateParts(b);
  const utcA = Date.UTC(pa.year, pa.month - 1, pa.day);
  const utcB = Date.UTC(pb.year, pb.month - 1, pb.day);
  return Math.round((utcB - utcA) / 86_400_000);
}

/** Gregorian weekday for a calendar date: 0 = Sunday .. 6 = Saturday. */
export function getLocalDateDayOfWeek(dateStr: LocalDateString): number {
  const { year, month, day } = parseLocalDateParts(dateStr);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function enumerateMonthDates(year: number, month: number): LocalDateString[] {
  const totalDays = getDaysInMonth(year, month);
  const m = String(month).padStart(2, '0');
  const dates: LocalDateString[] = [];
  for (let day = 1; day <= totalDays; day++) {
    dates.push(asLocalDate(`${year}-${m}-${String(day).padStart(2, '0')}`));
  }
  return dates;
}

/**
 * Pure calendar-date resolution for Bhawani Auto Parts day-wise attendance.
 * Uses only the organisation's local calendar date (no shift start/end or overnight windows).
 */
export function resolveDayWiseAttendanceDate(occurredAtUtc: Date, timeZone: string): LocalDateString {
  return toLocalDateInTimezone(occurredAtUtc, timeZone);
}

/**
 * Compute day-wise status & informational timestamps on self punch.
 * Multiple check-ins/check-outs never create multiple attendance days or calculate overtime/late minutes.
 */
export function evaluateDayWisePunch(params: {
  punchType: PunchType;
  occurredAtUtc: Date;
  existingFirstCheckInUtc: Date | null;
  existingLastCheckOutUtc: Date | null;
  existingStatus?: AttendanceStatus | null;
}): {
  status: AttendanceStatus;
  firstCheckInUtc: Date | null;
  lastCheckOutUtc: Date | null;
} {
  const firstCheckInUtc =
    params.punchType === 'CHECK_IN'
      ? params.existingFirstCheckInUtc ?? params.occurredAtUtc
      : params.existingFirstCheckInUtc;

  const lastCheckOutUtc =
    params.punchType === 'CHECK_OUT'
      ? params.occurredAtUtc
      : params.existingLastCheckOutUtc;

  // Preserving HALF_DAY if explicitly marked as half-day, otherwise recording PRESENT
  const status: AttendanceStatus =
    params.existingStatus === 'HALF_DAY' ? 'HALF_DAY' : 'PRESENT';

  return {
    status,
    firstCheckInUtc,
    lastCheckOutUtc,
  };
}
