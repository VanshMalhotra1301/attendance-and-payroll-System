import { addDaysToLocalDate, getLocalDateDayOfWeek } from '@modules/attendance/domain/attendance-evaluator';
import { AppError, type LocalDateString } from '@shared/kernel';
import type { HalfDayPortion } from './leave';

const MAX_LEAVE_RANGE_DAYS = 180;

export function enumerateDateRange(
  startDate: LocalDateString,
  endDate: LocalDateString,
): LocalDateString[] {
  if (startDate > endDate) {
    throw new AppError('VALIDATION_ERROR', 'Leave endDate must be on or after startDate.');
  }

  const dates: LocalDateString[] = [];
  let cursor = startDate;
  for (let i = 0; i <= MAX_LEAVE_RANGE_DAYS; i++) {
    dates.push(cursor);
    if (cursor === endDate) {
      return dates;
    }
    cursor = addDaysToLocalDate(cursor, 1);
  }
  throw new AppError(
    'VALIDATION_ERROR',
    `Leave request span cannot exceed ${MAX_LEAVE_RANGE_DAYS} days.`,
  );
}

export function calculateWorkingLeaveHalfDays(params: {
  startDate: LocalDateString;
  endDate: LocalDateString;
  halfDayPortion: HalfDayPortion;
  weeklyOffDays: readonly number[];
  holidayDates: ReadonlySet<string>;
}): {
  readonly workingDates: LocalDateString[];
  readonly totalHalfDays: number;
} {
  if (params.halfDayPortion !== 'NONE' && params.startDate !== params.endDate) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Half-day leave can only be requested for a single calendar date.',
    );
  }

  const allDates = enumerateDateRange(params.startDate, params.endDate);
  const workingDates = allDates.filter((date) => {
    if (params.holidayDates.has(date)) {
      return false;
    }
    const dow = getLocalDateDayOfWeek(date);
    return !params.weeklyOffDays.includes(dow);
  });

  if (workingDates.length === 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Selected leave dates fall entirely on holidays or weekly offs.',
    );
  }

  const totalHalfDays = params.halfDayPortion === 'NONE' ? workingDates.length * 2 : 1;
  return { workingDates, totalHalfDays };
}
