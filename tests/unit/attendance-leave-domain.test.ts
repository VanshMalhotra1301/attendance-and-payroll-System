import { describe, expect, it } from 'vitest';
import type { WorkShift } from '@modules/company/domain/company';
import {
  computeLateMinutes,
  computeWorkedAndOvertime,
  evaluateCompleteAttendanceDay,
  getLocalMinutesOfDay,
  resolveAttendanceDateForPunch,
  toLocalDateInTimezone,
} from '@modules/attendance/domain/attendance-evaluator';
import { calculateWorkingLeaveHalfDays } from '@modules/leave/domain/leave-calculator';
import { asLocalDate } from '@shared/kernel';

const dayShift: WorkShift = {
  id: 'shift-day',
  name: 'General Shift',
  code: 'GEN',
  startTimeMinutes: 9 * 60 + 30, // 09:30
  endTimeMinutes: 18 * 60 + 30, // 18:30
  isOvernight: false,
  breakMinutes: 60,
  graceLateMinutes: 15,
  halfDayThresholdMinutes: 240,
  fullDayThresholdMinutes: 450,
  overtimeEligible: true,
  overtimeThresholdMinutes: 540, // 9h
  weeklyOffDays: [0], // Sunday
  isDefault: true,
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const nightShift: WorkShift = {
  ...dayShift,
  id: 'shift-night',
  name: 'Night Shift',
  code: 'NIGHT',
  startTimeMinutes: 22 * 60, // 22:00
  endTimeMinutes: 6 * 60, // 06:00
  isOvernight: true,
  breakMinutes: 45,
  graceLateMinutes: 10,
  fullDayThresholdMinutes: 420,
  overtimeThresholdMinutes: 480,
};

describe('Phase 5 Unit: Attendance & Leave Domain Calculators', () => {
  it('evaluates company timezone date boundaries accurately across Asia/Kolkata and America/Chicago', () => {
    // 2026-12-18 19:00 UTC -> 2026-12-19 00:30 in IST (+5:30), still 2026-12-18 13:00 in Chicago (-6:00)
    const instant = new Date('2026-12-18T19:00:00.000Z');
    expect(toLocalDateInTimezone(instant, 'Asia/Kolkata')).toBe('2026-12-19');
    expect(getLocalMinutesOfDay(instant, 'Asia/Kolkata')).toBe(30);

    expect(toLocalDateInTimezone(instant, 'America/Chicago')).toBe('2026-12-18');
    expect(getLocalMinutesOfDay(instant, 'America/Chicago')).toBe(13 * 60);

    // Exact IST midnight boundary: 18:29:59Z is Dec 18, 18:30:00Z is Dec 19
    expect(toLocalDateInTimezone(new Date('2026-12-18T18:29:59.000Z'), 'Asia/Kolkata')).toBe('2026-12-18');
    expect(toLocalDateInTimezone(new Date('2026-12-18T18:30:00.000Z'), 'Asia/Kolkata')).toBe('2026-12-19');
  });

  it('attributes overnight shift check-in and next-morning check-out to the originating business date', () => {
    // Night shift starts Dec 18 22:00 IST (16:30 UTC) and ends Dec 19 06:00 IST (00:30 UTC)
    const checkIn = new Date('2026-12-18T16:45:00.000Z'); // Dec 18 22:15 IST (15 mins after 22:00, > 10m grace)
    const checkOut = new Date('2026-12-19T00:45:00.000Z'); // Dec 19 06:15 IST

    const inDate = resolveAttendanceDateForPunch({
      punchType: 'CHECK_IN',
      occurredAtUtc: checkIn,
      timeZone: 'Asia/Kolkata',
      shift: nightShift,
    });
    const outDate = resolveAttendanceDateForPunch({
      punchType: 'CHECK_OUT',
      occurredAtUtc: checkOut,
      timeZone: 'Asia/Kolkata',
      shift: nightShift,
    });

    expect(inDate).toBe('2026-12-18');
    expect(outDate).toBe('2026-12-18');

    const evaluated = evaluateCompleteAttendanceDay({
      attendanceDate: inDate,
      firstCheckInUtc: checkIn,
      lastCheckOutUtc: checkOut,
      shift: nightShift,
      timeZone: 'Asia/Kolkata',
    });

    // 8 hours gross (480) - 45 break = 435 worked -> >= 420 full day, late 15 mins (> 10 grace)
    expect(evaluated.lateMinutes).toBe(15);
    expect(evaluated.workedMinutes).toBe(435);
    expect(evaluated.status).toBe('LATE');
  });

  it('calculates grace period boundaries, late minutes, half-day, and overtime accurately', () => {
    const attendanceDate = asLocalDate('2026-12-18');

    // Within 15-minute grace: 09:44 IST = 04:14 UTC
    expect(
      computeLateMinutes({
        firstCheckInUtc: new Date('2026-12-18T04:14:00.000Z'),
        attendanceDate,
        timeZone: 'Asia/Kolkata',
        shift: dayShift,
      }),
    ).toBe(0);

    // Exact 15-minute grace boundary: 09:45 IST = 04:15 UTC
    expect(
      computeLateMinutes({
        firstCheckInUtc: new Date('2026-12-18T04:15:00.000Z'),
        attendanceDate,
        timeZone: 'Asia/Kolkata',
        shift: dayShift,
      }),
    ).toBe(0);

    // Exceeds grace: 09:46 IST = 04:16 UTC -> 16 mins late
    expect(
      computeLateMinutes({
        firstCheckInUtc: new Date('2026-12-18T04:16:00.000Z'),
        attendanceDate,
        timeZone: 'Asia/Kolkata',
        shift: dayShift,
      }),
    ).toBe(16);

    // Overtime calculation: 09:30 IST (04:00Z) to 20:30 IST (15:00Z) = 660 gross - 60 break = 600 worked (> 540 OT threshold -> 60 OT)
    const otEval = evaluateCompleteAttendanceDay({
      attendanceDate,
      firstCheckInUtc: new Date('2026-12-18T04:00:00.000Z'),
      lastCheckOutUtc: new Date('2026-12-18T15:00:00.000Z'),
      shift: dayShift,
      timeZone: 'Asia/Kolkata',
    });
    expect(otEval.status).toBe('PRESENT');
    expect(otEval.workedMinutes).toBe(600);
    expect(otEval.overtimeMinutes).toBe(60);

    // Half-day classification: 09:30 IST to 14:30 IST = 300 gross (>= 240 halfDay, < 450 fullDay)
    const halfEval = evaluateCompleteAttendanceDay({
      attendanceDate,
      firstCheckInUtc: new Date('2026-12-18T04:00:00.000Z'),
      lastCheckOutUtc: new Date('2026-12-18T09:00:00.000Z'),
      shift: dayShift,
      timeZone: 'Asia/Kolkata',
    });
    expect(halfEval.status).toBe('HALF_DAY');
    expect(halfEval.overtimeMinutes).toBe(0);

    // Worked below halfDay threshold (< 240 mins) -> ABSENT
    const shortWorked = computeWorkedAndOvertime({
      firstCheckInUtc: new Date('2026-12-18T04:00:00.000Z'),
      lastCheckOutUtc: new Date('2026-12-18T06:00:00.000Z'),
      shift: dayShift,
    });
    expect(shortWorked.workedMinutes).toBe(120);
  });

  it('excludes company holidays and weekly offs from leave working-day calculations', () => {
    // 2026-12-24 (Thu) .. 2026-12-28 (Mon): Fri 25 is Christmas holiday, Sun 27 is weeklyOff [0]
    const res = calculateWorkingLeaveHalfDays({
      startDate: asLocalDate('2026-12-24'),
      endDate: asLocalDate('2026-12-28'),
      halfDayPortion: 'NONE',
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
    });
    expect(res.workingDates).toEqual(['2026-12-24', '2026-12-26', '2026-12-28']);
    expect(res.totalHalfDays).toBe(6);

    // Half-day on single working date
    const halfRes = calculateWorkingLeaveHalfDays({
      startDate: asLocalDate('2026-12-24'),
      endDate: asLocalDate('2026-12-24'),
      halfDayPortion: 'FIRST_HALF',
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
    });
    expect(halfRes.totalHalfDays).toBe(1);

    // Leave exclusively on weekly off throws
    expect(() =>
      calculateWorkingLeaveHalfDays({
        startDate: asLocalDate('2026-12-27'),
        endDate: asLocalDate('2026-12-27'),
        halfDayPortion: 'NONE',
        weeklyOffDays: [0],
        holidayDates: new Set(),
      }),
    ).toThrowError(/holidays or weekly offs/);

    // Multi-day half-day throws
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
