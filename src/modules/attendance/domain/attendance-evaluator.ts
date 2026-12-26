import type { WorkShift } from '@modules/company/domain/company';
import { AppError, asLocalDate, type LocalDateString } from '@shared/kernel';
import type { AttendanceStatus, PunchType } from './attendance';

const DATE_PARTS_CACHE = new Map<string, Intl.DateTimeFormat>();
const TIME_PARTS_CACHE = new Map<string, Intl.DateTimeFormat>();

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

function getTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = TIME_PARTS_CACHE.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    });
    TIME_PARTS_CACHE.set(timeZone, fmt);
  }
  return fmt;
}

/** Convert a UTC instant into a YYYY-MM-DD local date in the company/branch timezone. */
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

/** Return minutes elapsed since local midnight (0..1439) in the given IANA timezone. */
export function getLocalMinutesOfDay(utcDate: Date, timeZone: string): number {
  const parts = getTimeFormatter(timeZone).formatToParts(utcDate);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  return hour * 60 + minute;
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
 * Determine which attendance business date a punch instant belongs to using the
 * company/branch timezone and overnight shift boundary rules.
 */
export function resolveAttendanceDateForPunch(params: {
  punchType: PunchType;
  occurredAtUtc: Date;
  timeZone: string;
  shift: WorkShift;
  checkoutBufferMinutes?: number;
}): LocalDateString {
  const localDate = toLocalDateInTimezone(params.occurredAtUtc, params.timeZone);
  if (!params.shift.isOvernight) {
    return localDate;
  }

  const localMinutes = getLocalMinutesOfDay(params.occurredAtUtc, params.timeZone);
  const buffer = params.checkoutBufferMinutes ?? 180;
  if (params.punchType === 'CHECK_OUT' || params.punchType === 'BREAK_START' || params.punchType === 'BREAK_END') {
    if (localMinutes <= params.shift.endTimeMinutes + buffer) {
      return addDaysToLocalDate(localDate, -1);
    }
  } else if (params.punchType === 'CHECK_IN' && localMinutes <= params.shift.endTimeMinutes) {
    return addDaysToLocalDate(localDate, -1);
  }
  return localDate;
}

export function computeLateMinutes(params: {
  firstCheckInUtc: Date;
  attendanceDate: LocalDateString;
  timeZone: string;
  shift: WorkShift;
}): number {
  const checkInDate = toLocalDateInTimezone(params.firstCheckInUtc, params.timeZone);
  const checkInMinutes = getLocalMinutesOfDay(params.firstCheckInUtc, params.timeZone);
  const dayOffset = diffLocalDays(params.attendanceDate, checkInDate);
  const relativeCheckInMinutes = dayOffset * 1440 + checkInMinutes;
  const delayMinutes = relativeCheckInMinutes - params.shift.startTimeMinutes;
  if (delayMinutes <= params.shift.graceLateMinutes) {
    return 0;
  }
  return delayMinutes;
}

export function computeWorkedAndOvertime(params: {
  firstCheckInUtc: Date | null;
  lastCheckOutUtc: Date | null;
  shift: WorkShift;
}): {
  grossMinutes: number;
  breakMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
} {
  if (!params.firstCheckInUtc || !params.lastCheckOutUtc) {
    return {
      grossMinutes: 0,
      breakMinutes: 0,
      workedMinutes: 0,
      overtimeMinutes: 0,
    };
  }

  const grossMinutes = Math.max(
    0,
    Math.floor((params.lastCheckOutUtc.getTime() - params.firstCheckInUtc.getTime()) / 60_000),
  );
  const applyBreak = grossMinutes > params.shift.breakMinutes + 120;
  const breakMinutes = applyBreak ? params.shift.breakMinutes : 0;
  const workedMinutes = Math.max(0, grossMinutes - breakMinutes);
  const overtimeMinutes =
    params.shift.overtimeEligible && workedMinutes > params.shift.overtimeThresholdMinutes
      ? workedMinutes - params.shift.overtimeThresholdMinutes
      : 0;

  return {
    grossMinutes,
    breakMinutes,
    workedMinutes,
    overtimeMinutes,
  };
}

export function evaluateAttendanceStatus(params: {
  attendanceDate: LocalDateString;
  firstCheckInUtc: Date | null;
  lastCheckOutUtc: Date | null;
  workedMinutes: number;
  lateMinutes: number;
  shift: WorkShift;
  isHoliday?: boolean;
}): AttendanceStatus {
  if (params.firstCheckInUtc && !params.lastCheckOutUtc) {
    return params.lateMinutes > 0 ? 'LATE' : 'PRESENT';
  }

  if (!params.firstCheckInUtc && !params.lastCheckOutUtc) {
    if (params.isHoliday) {
      return 'HOLIDAY';
    }
    const dow = getLocalDateDayOfWeek(params.attendanceDate);
    if (params.shift.weeklyOffDays.includes(dow)) {
      return 'WEEKLY_OFF';
    }
    return 'ABSENT';
  }

  if (params.workedMinutes < params.shift.halfDayThresholdMinutes) {
    return 'ABSENT';
  }
  if (params.workedMinutes < params.shift.fullDayThresholdMinutes) {
    return 'HALF_DAY';
  }
  if (params.lateMinutes > 0) {
    return 'LATE';
  }
  return 'PRESENT';
}

export function evaluateCompleteAttendanceDay(params: {
  attendanceDate: LocalDateString;
  firstCheckInUtc: Date | null;
  lastCheckOutUtc: Date | null;
  shift: WorkShift;
  timeZone: string;
  isHoliday?: boolean;
}): {
  status: AttendanceStatus;
  breakMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  overtimeMinutes: number;
} {
  const lateMinutes = params.firstCheckInUtc
    ? computeLateMinutes({
        firstCheckInUtc: params.firstCheckInUtc,
        attendanceDate: params.attendanceDate,
        timeZone: params.timeZone,
        shift: params.shift,
      })
    : 0;

  const { breakMinutes, workedMinutes, overtimeMinutes } = computeWorkedAndOvertime({
    firstCheckInUtc: params.firstCheckInUtc,
    lastCheckOutUtc: params.lastCheckOutUtc,
    shift: params.shift,
  });

  const status = evaluateAttendanceStatus({
    attendanceDate: params.attendanceDate,
    firstCheckInUtc: params.firstCheckInUtc,
    lastCheckOutUtc: params.lastCheckOutUtc,
    workedMinutes,
    lateMinutes,
    shift: params.shift,
    isHoliday: params.isHoliday,
  });

  return {
    status,
    breakMinutes,
    workedMinutes,
    lateMinutes,
    overtimeMinutes,
  };
}
