import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { getRuntimeConfig } from '@infra/config/runtime';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { middleware } from '@/middleware';
import {
  requireEmployeeAccess,
  requireManagementAccess,
  requirePermission,
} from '@/server/auth/guards';

describe('Phase 7 & 9 Integration: Employee Self-Service, Notifications & Access Security', () => {
  it('blocks direct URL access to /admin/* via middleware and rejects manipulated IDs and management APIs', async () => {
    const container = createAppContainer(createSeededInMemoryStore());
    const config = getRuntimeConfig();

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p7_own' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p7_emp' },
    );

    const { ctx: ownerCtx } = await requirePermission('payroll:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    const cookieHeader = `${config.sessionCookieName}=${rahulLogin.signedToken}`;

    const resAdminDirect = await middleware(
      new NextRequest('http://localhost:3000/admin', { headers: { cookie: cookieHeader } }),
    );
    expect(resAdminDirect.status).toBe(307);
    expect(resAdminDirect.headers.get('location')).toContain('/employee');

    const resEmpProfileAdminDirect = await middleware(
      new NextRequest(`http://localhost:3000/admin/employees/${DEMO_IDS.bhawani.empVikram}`, {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(resEmpProfileAdminDirect.status).toBe(307);
    expect(resEmpProfileAdminDirect.headers.get('location')).toContain('/employee');

    const resUsersDirect = await middleware(
      new NextRequest('http://localhost:3000/admin/users', {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(resUsersDirect.status).toBe(307);
    expect(resUsersDirect.headers.get('location')).toContain('/employee');

    const resEmployeeOwn = await middleware(
      new NextRequest('http://localhost:3000/employee?tab=compensation', {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(resEmployeeOwn.status).toBe(200);

    const resUnauthApi = await middleware(new NextRequest('http://localhost:3000/api/v1/employees/me'));
    expect(resUnauthApi.status).toBe(401);

    const resUnauthUi = await middleware(new NextRequest('http://localhost:3000/employee'));
    expect(resUnauthUi.status).toBe(307);
    expect(resUnauthUi.headers.get('location')).toContain('/login');

    await expect(
      requireManagementAccess({ rawToken: rahulLogin.signedToken, container }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      requireEmployeeAccess({
        rawToken: rahulLogin.signedToken,
        targetEmployeeId: DEMO_IDS.bhawani.empVikram,
        container,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Manipulated employee IDs across service endpoints reject with FORBIDDEN
    const otherEmpId = DEMO_IDS.bhawani.empVikram;

    await expect(
      container.services.employee.getEmployeeById(rahulCtx, otherEmpId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.employee.listSalaryHistory(rahulCtx, otherEmpId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.employee.listDocuments(rahulCtx, otherEmpId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.attendance.listRecords(
        rahulCtx,
        { employeeId: otherEmpId },
        { page: 1, pageSize: 10 },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.attendance.getMonthlyCalendar(rahulCtx, {
        year: 2026,
        month: 12,
        employeeId: otherEmpId,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.attendance.listRegularizations(rahulCtx, { employeeId: otherEmpId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.leave.listBalances(rahulCtx, otherEmpId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.leave.listRequests(rahulCtx, { page: 1, pageSize: 10 }, { employeeId: otherEmpId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.listPayslips(rahulCtx, { page: 1, pageSize: 10 }, otherEmpId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.listSalaryPayments(rahulCtx, { employeeId: otherEmpId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.listAdvances(rahulCtx, { page: 1, pageSize: 10 }, otherEmpId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.createAdvance(rahulCtx, {
        employeeId: otherEmpId,
        amountMinor: 500000,
        advanceDate: '2026-12-10',
        paymentMethod: 'CASH',
        remarks: 'Attempted impersonation',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.createAdvance(rahulCtx, {
        employeeId: DEMO_IDS.bhawani.empRahul,
        amountMinor: 500000,
        advanceDate: '2026-12-10',
        paymentMethod: 'CASH',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const run = await container.services.payroll.createAndCalculateRun(ownerCtx, {
      year: 2026,
      month: 12,
      autoCalculate: true,
    });
    const app = await container.services.payroll.transitionRun(ownerCtx, run.run.id, 'APPROVED', {
      expectedVersion: run.run.version,
    });
    await container.services.payroll.transitionRun(ownerCtx, app.run.id, 'FINALIZED', {
      expectedVersion: app.run.version,
      acknowledgeWarnings: true,
    });

    const allSlips = await container.services.payroll.listPayslips(ownerCtx, {
      page: 1,
      pageSize: 20,
    });
    const vikramSlip = allSlips.items.find(
      (s) => s.employeeId === DEMO_IDS.bhawani.empVikram && s.year === 2026 && s.month === 12,
    )!;

    await expect(
      container.services.payroll.getPayslipById(rahulCtx, vikramSlip.id),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.generatePayslipPdf(rahulCtx, vikramSlip.id),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      container.services.employee.updateEmployee(rahulCtx, DEMO_IDS.bhawani.empRahul, {
        firstName: 'Hacked',
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.employee.reviseSalaryPackage(rahulCtx, DEMO_IDS.bhawani.empRahul, {
        monthlyCtcMinor: 9900000,
        effectiveFrom: '2026-12-20',
        items: [],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.audit.listLogs(rahulCtx, {}, { page: 1, pageSize: 10 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.notification.publishAnnouncement(rahulCtx, {
        title: 'Unauthorized Notice',
        body: 'Should not succeed',
        sendEmail: false,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.notification.sendAttendanceReminders(rahulCtx, {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('supports employee self-profile updates and dispatches in-app & mock email notifications across salary, leave, attendance & announcements', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p7_n_own' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p7_n_emp' },
    );

    const { ctx: ownerCtx } = await requirePermission('payroll:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    const initialProfile = await container.services.employee.getSelfProfile(rahulCtx);
    const updatedProfile = await container.services.employee.updateSelfProfile(rahulCtx, {
      phone: '+91-9811999999',
      bankAccountMasked: 'XXXX-XXXX-8888',
      bankIfscOrRouting: 'ICIC0000999',
      profileInfo: {
        address: 'Sector 14, Gurugram',
        emergencyContactName: 'Priya Sharma',
        emergencyContactPhone: '+91-9811111111',
      },
      expectedVersion: initialProfile.version,
    });
    expect(updatedProfile.phone).toBe('+91-9811999999');
    expect(updatedProfile.profileInfo?.address).toBe('Sector 14, Gurugram');
    expect(updatedProfile.version).toBe(initialProfile.version + 1);

    const pendingLeaves = await container.services.leave.listRequests(rahulCtx, {
      page: 1,
      pageSize: 10,
    });
    const seedLeave = pendingLeaves.items.find((l) => l.status === 'PENDING')!;
    await container.services.leave.decideLeave(ownerCtx, seedLeave.id, {
      decision: 'APPROVED',
      reviewComment: 'Approved for family break',
      expectedVersion: seedLeave.version,
    });

    const run = await container.services.payroll.createAndCalculateRun(ownerCtx, {
      year: 2026,
      month: 12,
      autoCalculate: true,
    });
    const app = await container.services.payroll.transitionRun(ownerCtx, run.run.id, 'APPROVED', {
      expectedVersion: run.run.version,
    });
    const finalized = await container.services.payroll.transitionRun(
      ownerCtx,
      app.run.id,
      'FINALIZED',
      {
        expectedVersion: app.run.version,
        acknowledgeWarnings: true,
      },
    );
    const rahulEntry = finalized.entries.find((e) => e.employeeId === DEMO_IDS.bhawani.empRahul)!;
    await container.services.payroll.recordSalaryPayment(ownerCtx, {
      payrollEntryId: rahulEntry.id,
      amountMinor: Math.floor(rahulEntry.netPayMinor / 2),
      paymentDate: '2026-12-22',
      paymentMethod: 'NEFT_RTGS',
      referenceNumber: 'UTR-P7-NOTIFY-01',
    });

    const reminderRes = await container.services.notification.sendAttendanceReminders(ownerCtx, {
      attendanceDate: '2026-12-19',
      message: 'Please punch in via QR kiosk before 09:45 IST.',
    });
    expect(reminderRes.sentCount).toBeGreaterThanOrEqual(2);

    const annRes = await container.services.notification.publishAnnouncement(ownerCtx, {
      title: 'Annual Safety & Bonus Townhall',
      body: 'All employees are invited to the assembly floor Friday at 4 PM.',
      sendEmail: true,
    });
    expect(annRes.recipientCount).toBeGreaterThanOrEqual(2);

    const feed = await container.services.notification.listMyNotifications(rahulCtx);
    const templates = new Set(feed.items.map((n) => n.templateKey));
    expect(templates.has('LEAVE_DECISION')).toBe(true);
    expect(templates.has('PAYSLIP_PUBLISHED')).toBe(true);
    expect(templates.has('SALARY_PAYMENT_RECORDED')).toBe(true);
    expect(templates.has('ATTENDANCE_REMINDER')).toBe(true);
    expect(templates.has('ORGANISATION_ANNOUNCEMENT')).toBe(true);
    expect(feed.unreadCount).toBeGreaterThanOrEqual(5);

    const rahulEmails = container.providers.email.sentEmails.filter(
      (e) => e.to === 'rahul.sharma@bhawaniauto.local',
    );
    const emailTemplates = new Set(rahulEmails.map((e) => e.templateKey));
    expect(emailTemplates.has('LEAVE_DECISION')).toBe(true);
    expect(emailTemplates.has('SALARY_PAYMENT_RECORDED')).toBe(true);
    expect(emailTemplates.has('ATTENDANCE_REMINDER')).toBe(true);
    expect(emailTemplates.has('ORGANISATION_ANNOUNCEMENT')).toBe(true);

    const ownerFeed = await container.services.notification.listMyNotifications(ownerCtx);
    const ownerAnn = ownerFeed.items.find((n) => n.templateKey === 'ORGANISATION_ANNOUNCEMENT')!;
    await expect(
      container.services.notification.markRead(rahulCtx, ownerAnn.id),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const firstNotif = feed.items[0]!;
    const readOne = await container.services.notification.markRead(rahulCtx, firstNotif.id);
    expect(readOne.readAt).not.toBeNull();

    const afterOne = await container.services.notification.listMyNotifications(rahulCtx);
    expect(afterOne.unreadCount).toBe(feed.unreadCount - 1);

    await container.services.notification.markAllRead(rahulCtx);
    const afterAll = await container.services.notification.listMyNotifications(rahulCtx);
    expect(afterAll.unreadCount).toBe(0);
  });
});
