import { describe, expect, it } from 'vitest';
import {
  evaluateDayWisePunch,
  resolveDayWiseAttendanceDate,
  toLocalDateInTimezone,
} from '@modules/attendance/domain/attendance-evaluator';
import { calculateWorkingLeaveHalfDays } from '@modules/leave/domain/leave-calculator';
import { asLocalDate } from '@shared/kernel';

describe('Day-Wise Attendance & Leave Domain Calculators', () => {
  it('evaluates company timezone date boundaries accurately across Asia/Kolkata and America/Chicago', () => {
    const instant = new Date('2026-12-18T19:00:00.000Z');
    expect(toLocalDateInTimezone(instant, 'Asia/Kolkata')).toBe('2026-12-19');
    expect(toLocalDateInTimezone(instant, 'America/Chicago')).toBe('2026-12-18');

    expect(toLocalDateInTimezone(new Date('2026-12-18T18:29:59.000Z'), 'Asia/Kolkata')).toBe('2026-12-18');
    expect(toLocalDateInTimezone(new Date('2026-12-18T18:30:00.000Z'), 'Asia/Kolkata')).toBe('2026-12-19');
  });

  it('evaluates day-wise calendar attendance without shift timing penalties or hour-based deductions', () => {
    const checkIn = new Date('2026-12-18T06:00:00.000Z');
    const secondCheckIn = new Date('2026-12-18T06:45:00.000Z');
    const checkOut = new Date('2026-12-18T07:30:00.000Z');

    const attDate = resolveDayWiseAttendanceDate(checkIn, 'Asia/Kolkata');
    expect(attDate).toBe('2026-12-18');

    const dayEval1 = evaluateDayWisePunch({
      punchType: 'CHECK_IN',
      occurredAtUtc: checkIn,
      existingFirstCheckInUtc: null,
      existingLastCheckOutUtc: null,
    });
    expect(dayEval1.status).toBe('PRESENT');
    expect(dayEval1.firstCheckInUtc).toEqual(checkIn);
    expect(dayEval1.lastCheckOutUtc).toBeNull();

    // Multiple check-ins keep firstCheckInUtc informational timestamp and PRESENT day status
    const dayEval2 = evaluateDayWisePunch({
      punchType: 'CHECK_IN',
      occurredAtUtc: secondCheckIn,
      existingFirstCheckInUtc: dayEval1.firstCheckInUtc,
      existingLastCheckOutUtc: dayEval1.lastCheckOutUtc,
      existingStatus: dayEval1.status,
    });
    expect(dayEval2.status).toBe('PRESENT');
    expect(dayEval2.firstCheckInUtc).toEqual(checkIn);

    const dayEval3 = evaluateDayWisePunch({
      punchType: 'CHECK_OUT',
      occurredAtUtc: checkOut,
      existingFirstCheckInUtc: dayEval2.firstCheckInUtc,
      existingLastCheckOutUtc: dayEval2.lastCheckOutUtc,
      existingStatus: dayEval2.status,
    });
    expect(dayEval3.status).toBe('PRESENT');
    expect(dayEval3.firstCheckInUtc).toEqual(checkIn);
    expect(dayEval3.lastCheckOutUtc).toEqual(checkOut);
  });

  it('excludes company holidays and weekly offs from leave working-day calculations', () => {
    const res = calculateWorkingLeaveHalfDays({
      startDate: asLocalDate('2026-12-24'),
      endDate: asLocalDate('2026-12-28'),
      halfDayPortion: 'NONE',
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
    });
    expect(res.workingDates).toEqual(['2026-12-24', '2026-12-26', '2026-12-28']);
    expect(res.totalHalfDays).toBe(6);

    const halfRes = calculateWorkingLeaveHalfDays({
      startDate: asLocalDate('2026-12-24'),
      endDate: asLocalDate('2026-12-24'),
      halfDayPortion: 'FIRST_HALF',
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
    });
    expect(halfRes.totalHalfDays).toBe(1);

    expect(() =>
      calculateWorkingLeaveHalfDays({
        startDate: asLocalDate('2026-12-27'),
        endDate: asLocalDate('2026-12-27'),
        halfDayPortion: 'NONE',
        weeklyOffDays: [0],
        holidayDates: new Set(),
      }),
    ).toThrowError(/holidays or weekly offs/);

    expect(() =>
      calculateWorkingLeaveHalfDays({
        startDate: asLocalDate('2026-12-24'),
        endDate: asLocalDate('2026-12-26'),
        halfDayPortion: 'FIRST_HALF',
        weeklyOffDays: [0],
        holidayDates: new Set(),
      }),
    ).toThrowError(/single calendar date/);
  });
});
