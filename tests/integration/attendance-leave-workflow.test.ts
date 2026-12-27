import { describe, expect, it } from 'vitest';
import type { Clock } from '@shared/kernel';
import { AppError, asLocalDate } from '@shared/kernel';
import { ManualAttendanceSchema } from '@shared/contracts';
import { createAppContainer } from '@infra/container';
import { InMemoryAttendanceRepository } from '@infra/persistence/memory/attendance-leave.memory-repo';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { requireEmployeeAccess, requirePermission } from '@/server/auth/guards';

function createMutableClock(
  initialIso: string,
): Clock & { setTime(iso: string): void; advanceSeconds(sec: number): void } {
  let current = new Date(initialIso);
  return {
    now: () => new Date(current.getTime()),
    nowIso: () => current.toISOString(),
    setTime(iso: string) {
      current = new Date(iso);
    },
    advanceSeconds(sec: number) {
      current = new Date(current.getTime() + sec * 1000);
    },
  };
}

describe('Phase 5 & 9 Integration: Day-Wise Attendance, QR Tokens, Corrections, Leaves & Authorization', () => {
  it('enforces one attendance record per date cleanly even across multiple check-in/out punches in Asia/Kolkata', async () => {
    const store = createSeededInMemoryStore();
    const clock = createMutableClock('2026-12-18T04:20:00.000Z');
    const container = createAppContainer(store, clock);

    const empLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_1' },
    );
    const { ctx: empCtx } = await requireEmployeeAccess({ rawToken: empLogin.signedToken, container });

    const checkInRec = await container.services.attendance.recordPunch(
      empCtx,
      { punchType: 'CHECK_IN', source: 'WEB' },
      'p5-idem-1',
    );
    expect(checkInRec.attendanceDate).toBe('2026-12-18');
    expect(checkInRec.status).toBe('PRESENT');
    expect(checkInRec.firstCheckInUtc).toBe('2026-12-18T04:20:00.000Z');
    expect(checkInRec.source).toBe('WEB');

    // Duplicate same-date CHECK_IN without idempotency updates informational timestamp without creating a 2nd day
    clock.setTime('2026-12-18T06:00:00.000Z');
    const secondPunchSameDay = await container.services.attendance.recordPunch(
      empCtx,
      { punchType: 'CHECK_IN', source: 'MOBILE_WEB' },
      'p5-idem-2',
    );
    expect(secondPunchSameDay.id).toBe(checkInRec.id);
    expect(secondPunchSameDay.status).toBe('PRESENT');

    const rawRepo = new InMemoryAttendanceRepository(store);
    await expect(
      rawRepo.saveRecord(empCtx, {
        id: '99999999-0000-4000-8000-000000000999',
        employeeId: DEMO_IDS.bhawani.empRahul,
        attendanceDate: asLocalDate('2026-12-18'),
        status: 'PRESENT',
        firstCheckInUtc: null,
        lastCheckOutUtc: null,
        isRegularized: false,
        regularizationId: null,
        leaveRequestId: null,
        source: 'WEB',
        notes: null,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).rejects.toThrowError(AppError);

    clock.setTime('2026-12-18T15:20:00.000Z');
    const checkOutRec = await container.services.attendance.recordPunch(empCtx, {
      punchType: 'CHECK_OUT',
      source: 'MOBILE_WEB',
    });
    expect(checkOutRec.id).toBe(checkInRec.id);
    expect(checkOutRec.lastCheckOutUtc).toBe('2026-12-18T15:20:00.000Z');
    expect(checkOutRec.status).toBe('PRESENT');
    expect(checkOutRec.source).toBe('MOBILE_WEB');

    // Verify still strictly 1 record in Dec 18 range
    const listOnDate = await container.services.attendance.listRecords(
      empCtx,
      {
        employeeId: DEMO_IDS.bhawani.empRahul,
        fromDate: asLocalDate('2026-12-18'),
        toDate: asLocalDate('2026-12-18'),
      },
      { page: 1, pageSize: 10 },
    );
    expect(listOnDate.items).toHaveLength(1);
  });

  it('verifies signed and expiring QR tokens and blocks expired and tampered scans', async () => {
    const clock = createMutableClock('2026-12-19T03:55:00.000Z');
    const container = createAppContainer(createSeededInMemoryStore(), clock);

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_qr' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_qr_r' },
    );

    const { ctx: adminCtx } = await requirePermission('attendance:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    await expect(
      container.services.attendance.generateQrToken(rahulCtx, { ttlSeconds: 120 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const qr = await container.services.attendance.generateQrToken(adminCtx, {
      branchId: DEMO_IDS.bhawani.branchWh,
      punchType: 'CHECK_IN',
      ttlSeconds: 60,
    });

    await expect(
      container.services.attendance.recordQrPunch(rahulCtx, { token: `${qr.token}tamper` }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    const qrRec = await container.services.attendance.recordQrPunch(rahulCtx, { token: qr.token });
    expect(qrRec.attendanceDate).toBe('2026-12-19');
    expect(qrRec.status).toBe('PRESENT');
    expect(qrRec.source).toBe('QR');

    clock.advanceSeconds(65);
    await expect(
      container.services.attendance.recordQrPunch(rahulCtx, { token: qr.token }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('supports manual entry, bulk marking, regularizations, audit logs, and blocks finalized payroll dates', async () => {
    const container = createAppContainer(createSeededInMemoryStore());
    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_own' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_emp' },
    );

    const { ctx: ownerCtx } = await requirePermission('attendance:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    const parsedManual = ManualAttendanceSchema.parse({
      employeeId: DEMO_IDS.bhawani.empRahul,
      attendanceDate: '2026-12-21',
      status: 'ON_LEAVE',
      notes: 'Manual leave normalization check',
    });
    expect(parsedManual.status).toBe('LEAVE');

    await expect(
      container.services.attendance.recordManualAttendance(rahulCtx, parsedManual),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      container.services.attendance.bulkMarkAttendance(rahulCtx, {
        attendanceDate: '2026-12-22',
        status: 'PRESENT',
        overwriteExisting: false,
        entries: [{ employeeId: DEMO_IDS.bhawani.empRahul }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const manualRec = await container.services.attendance.recordManualAttendance(
      ownerCtx,
      parsedManual,
    );
    expect(manualRec.status).toBe('LEAVE');
    expect(manualRec.source).toBe('ADMIN_OVERRIDE');

    const bulkRes1 = await container.services.attendance.bulkMarkAttendance(ownerCtx, {
      attendanceDate: '2026-12-21',
      status: 'PRESENT',
      overwriteExisting: false,
      entries: [
        { employeeId: DEMO_IDS.bhawani.empRahul },
        { employeeId: DEMO_IDS.bhawani.empPriya },
      ],
    });
    expect(bulkRes1.skippedCount).toBe(1);
    expect(bulkRes1.createdCount).toBe(1);

    const submittedReg = await container.services.attendance.submitRegularization(rahulCtx, {
      attendanceDate: '2026-12-17',
      requestedCheckInUtc: '2026-12-17T04:00:00.000Z',
      requestedCheckOutUtc: '2026-12-17T13:15:00.000Z',
      reason: 'Field visit before reaching factory gate',
    });
    expect(submittedReg.status).toBe('PENDING');

    const approvedReg = await container.services.attendance.decideRegularization(
      ownerCtx,
      submittedReg.id,
      {
        decision: 'APPROVED',
        reviewComment: 'Verified with dispatch manager',
        expectedVersion: submittedReg.version,
      },
    );
    expect(approvedReg.status).toBe('APPROVED');

    const cal = await container.services.attendance.getMonthlyCalendar(rahulCtx, {
      year: 2026,
      month: 12,
    });
    const dec17 = cal.days.find((d) => d.date === '2026-12-17');
    expect(dec17?.status).toBe('PRESENT');
    expect(dec17?.isRegularized).toBe(true);
    expect(dec17?.source).toBe('REGULARIZATION');

    const logs = await container.services.audit.listLogs(ownerCtx, {}, { page: 1, pageSize: 50 });
    const actions = logs.items.map((l) => l.action);
    expect(actions).toContain('ATTENDANCE_MANUAL_CREATED');
    expect(actions).toContain('ATTENDANCE_BULK_MARKED');
    expect(actions).toContain('ATTENDANCE_REGULARIZATION_SUBMITTED');
    expect(actions).toContain('ATTENDANCE_REGULARIZATION_APPROVED');

    await expect(
      container.services.attendance.recordManualAttendance(ownerCtx, {
        employeeId: DEMO_IDS.bhawani.empRahul,
        attendanceDate: '2026-11-15',
        status: 'PRESENT',
      }),
    ).rejects.toMatchObject({ code: 'PAYROLL_PERIOD_LOCKED' });
  });

  it('manages paid & unpaid leaves, balances, holidays/weekly offs exclusion & attendance sync', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_lv_admin' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p5_lv_r' },
    );

    const { ctx: adminCtx } = await requirePermission('leave:approve', {
      rawToken: adminLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    const paidReq = await container.services.leave.applyLeave(rahulCtx, {
      leaveTypeId: DEMO_IDS.bhawani.leaveEl,
      startDate: '2026-12-24',
      endDate: '2026-12-26',
      halfDayPortion: 'NONE',
      reason: 'Festival break around Christmas holiday',
    });
    expect(paidReq.totalHalfDays).toBe(4);

    // Employee cannot approve own leave
    await expect(
      container.services.leave.decideLeave(rahulCtx, paidReq.id, {
        decision: 'APPROVED',
        expectedVersion: paidReq.version,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const approvedPaid = await container.services.leave.decideLeave(adminCtx, paidReq.id, {
      decision: 'APPROVED',
      expectedVersion: paidReq.version,
      reviewComment: 'Approved paid leave by Admin',
    });
    expect(approvedPaid.status).toBe('APPROVED');

    const cal = await container.services.attendance.getMonthlyCalendar(rahulCtx, {
      year: 2026,
      month: 12,
    });
    expect(cal.days.find((d) => d.date === '2026-12-24')?.status).toBe('LEAVE');
    expect(cal.days.find((d) => d.date === '2026-12-25')?.status).toBe('HOLIDAY');
    expect(cal.days.find((d) => d.date === '2026-12-26')?.status).toBe('LEAVE');

    await expect(
      container.services.leave.applyLeave(rahulCtx, {
        leaveTypeId: DEMO_IDS.bhawani.leaveSl,
        startDate: '2027-01-04',
        endDate: '2027-01-25',
        halfDayPortion: 'NONE',
        reason: 'Exceeds annual sick leave quota',
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_LEAVE_BALANCE' });

    const lopReq = await container.services.leave.applyLeave(rahulCtx, {
      leaveTypeId: DEMO_IDS.bhawani.leaveLop,
      startDate: '2027-02-01',
      endDate: '2027-02-02',
      halfDayPortion: 'NONE',
      reason: 'Unpaid personal travel',
    });
    expect(lopReq.isPaid).toBe(false);
    expect(lopReq.totalHalfDays).toBe(4);

    const cancelled = await container.services.leave.cancelLeave(rahulCtx, lopReq.id, {
      expectedVersion: lopReq.version,
      reason: 'Leave no longer needed',
    });
    expect(cancelled.status).toBe('CANCELLED');
  });
});
