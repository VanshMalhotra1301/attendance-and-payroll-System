import { describe, expect, it } from 'vitest';
import { AppError } from '@shared/kernel';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { requireAuthenticatedUser, requirePermission } from '@/server/auth/guards';

describe('Phase 4 & 9 Integration: Employee Management, Documents, Separation & Org Settings', () => {
  it('performs full employee CRUD, search, sorting, filtering, pagination, and optimistic locking', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_1' },
    );
    const { ctx } = await requirePermission('employee:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const created = await container.services.employee.createEmployee(ctx, {
      employeeCode: 'BAP-010',
      firstName: 'Anil',
      lastName: 'Kapoor',
      workEmail: 'anil.kapoor@bhawaniauto.local',
      phone: '+91-9811000010',
      branchId: DEMO_IDS.bhawani.branchHq,
      departmentId: DEMO_IDS.bhawani.deptOps,
      designationId: DEMO_IDS.bhawani.desigTech,
      defaultShiftId: DEMO_IDS.bhawani.shiftGeneral,
      employmentType: 'FULL_TIME',
      joiningDate: '2026-12-10',
      monthlySalaryMinor: 5200000,
      userRole: 'EMPLOYEE',
      profileInfo: {
        address: 'Sector 18, Noida',
        permanentAddress: 'Gomti Nagar, Lucknow',
        personalEmail: 'anil.personal@example.com',
        dateOfBirth: '1993-08-12',
        gender: 'Male',
        bloodGroup: 'B+',
        emergencyContactName: 'Sunita Kapoor',
        emergencyContactPhone: '+91-9811000011',
        emergencyContactRelation: 'Spouse',
      },
      sendInvite: true,
    });

    expect(created.employee.employeeCode).toBe('BAP-010');
    expect(created.employee.monthlySalaryMinor).toBe(5200000);
    expect(created.employee.profileInfo?.emergencyContactRelation).toBe('Spouse');
    expect(created.inviteTokenPreview).toBeTruthy();

    await expect(
      container.services.employee.createEmployee(ctx, {
        employeeCode: 'BAP-010',
        firstName: 'Dup',
        lastName: 'Code',
        workEmail: 'unique@bhawaniauto.local',
        branchId: DEMO_IDS.bhawani.branchHq,
        defaultShiftId: DEMO_IDS.bhawani.shiftGeneral,
        employmentType: 'FULL_TIME',
        joiningDate: '2026-12-10',
        userRole: 'EMPLOYEE',
        sendInvite: false,
      }),
    ).rejects.toThrow(/already exists/);

    await expect(
      container.services.employee.createEmployee(ctx, {
        employeeCode: 'BAP-011',
        firstName: 'Dup',
        lastName: 'Email',
        workEmail: 'anil.kapoor@bhawaniauto.local',
        branchId: DEMO_IDS.bhawani.branchHq,
        defaultShiftId: DEMO_IDS.bhawani.shiftGeneral,
        employmentType: 'FULL_TIME',
        joiningDate: '2026-12-10',
        userRole: 'EMPLOYEE',
        sendInvite: false,
      }),
    ).rejects.toThrow(/already belongs/);

    const updated = await container.services.employee.updateEmployee(ctx, created.employee.id, {
      phone: '+91-9811999999',
      departmentId: DEMO_IDS.bhawani.deptSales,
      expectedVersion: 1,
    });
    expect(updated.version).toBe(2);
    expect(updated.phone).toBe('+91-9811999999');
    expect(updated.departmentId).toBe(DEMO_IDS.bhawani.deptSales);

    await expect(
      container.services.employee.updateEmployee(ctx, created.employee.id, {
        firstName: 'Stale',
        expectedVersion: 1,
      }),
    ).rejects.toThrow(/modified concurrently/);

    const page1 = await container.services.employee.listEmployees(
      ctx,
      {},
      { page: 1, pageSize: 2, sortBy: 'fullName', sortOrder: 'asc' },
    );
    expect(page1.totalItems).toBe(4);
    expect(page1.totalPages).toBe(2);
    expect(page1.items).toHaveLength(2);
    expect(page1.items[0]?.firstName).toBe('Anil');

    const searchRes = await container.services.employee.listEmployees(
      ctx,
      { search: '9811999999' },
      { page: 1, pageSize: 10 },
    );
    expect(searchRes.items).toHaveLength(1);
    expect(searchRes.items[0]?.id).toBe(created.employee.id);
  });

  it('activates/deactivates employees, supports document upload & safe exit preserving historical payroll/attendance', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_2' },
    );
    const { ctx } = await requirePermission('employee:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_2b' },
    );

    // Upload an official PDF document for Rahul
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const uploadedDoc = await container.services.employee.uploadDocument(
      ctx,
      DEMO_IDS.bhawani.empRahul,
      {
        title: 'Signed Offer Letter',
        category: 'OFFER_LETTER',
        fileName: 'rahul-offer.pdf',
        dataUrl: `data:application/pdf;base64,${validPdf.toString('base64')}`,
      },
    );
    expect(uploadedDoc.checksumSha256).toHaveLength(64);

    // Suspend Rahul -> revokes session immediately
    const suspended = await container.services.employee.toggleEmployeeStatus(
      ctx,
      DEMO_IDS.bhawani.empRahul,
      { status: 'SUSPENDED', reason: 'Temporary review', expectedVersion: 1 },
    );
    expect(suspended.status).toBe('SUSPENDED');
    await expect(
      requireAuthenticatedUser({ rawToken: rahulLogin.signedToken, container }),
    ).rejects.toThrow(AppError);

    // Reactivate Rahul -> can log in again
    const reactivated = await container.services.employee.toggleEmployeeStatus(
      ctx,
      DEMO_IDS.bhawani.empRahul,
      { status: 'ACTIVE', expectedVersion: 2 },
    );
    expect(reactivated.status).toBe('ACTIVE');
    const rahulRelogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_2c' },
    );
    expect(rahulRelogin.actor.employeeId).toBe(DEMO_IDS.bhawani.empRahul);

    // Process safe exit & archival -> sessions revoked, hidden from default active list, payslips & attendance retained
    const archived = await container.services.employee.archiveEmployee(ctx, DEMO_IDS.bhawani.empRahul, {
      exitType: 'RESIGNATION',
      terminationDate: '2026-12-20',
      lastWorkingDate: '2026-12-20',
      reason: 'Voluntary resignation after handover',
      exitNotes: 'All factory tools and ID card surrendered',
      expectedVersion: 3,
    });
    expect(archived.status).toBe('TERMINATED');
    expect(archived.exitType).toBe('RESIGNATION');
    expect(archived.archivedAt).toBeTruthy();

    await expect(
      requireAuthenticatedUser({ rawToken: rahulRelogin.signedToken, container }),
    ).rejects.toThrow(AppError);

    const activeList = await container.services.employee.listEmployees(
      ctx,
      { includeArchived: false },
      { page: 1, pageSize: 20 },
    );
    expect(activeList.items.some((e) => e.id === DEMO_IDS.bhawani.empRahul)).toBe(false);

    const allList = await container.services.employee.listEmployees(
      ctx,
      { includeArchived: true },
      { page: 1, pageSize: 20 },
    );
    expect(allList.items.some((e) => e.id === DEMO_IDS.bhawani.empRahul)).toBe(true);

    // Historical payslips & attendance preserved
    const payslips = await container.services.payroll.listPayslips(ctx, { page: 1, pageSize: 10 });
    expect(payslips.items.some((p) => p.employeeId === DEMO_IDS.bhawani.empRahul)).toBe(true);

    const attHistory = await container.services.attendance.listRecords(
      ctx,
      { employeeId: DEMO_IDS.bhawani.empRahul },
      { page: 1, pageSize: 20 },
    );
    expect(attHistory.items.length).toBeGreaterThan(0);

    // Editing archived employee blocked
    await expect(
      container.services.employee.updateEmployee(ctx, DEMO_IDS.bhawani.empRahul, {
        phone: '+91-0000000000',
        expectedVersion: 4,
      }),
    ).rejects.toThrow(/Exited or terminated/);
  });

  it('tracks salary history and closes prior packages cleanly on salary revision', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_3' },
    );
    const { ctx } = await requirePermission('employee:salary:write', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const beforeHistory = await container.services.employee.listSalaryHistory(
      ctx,
      DEMO_IDS.bhawani.empRahul,
    );
    expect(beforeHistory).toHaveLength(2);
    expect(beforeHistory[0]?.effectiveTo).toBeNull();

    await expect(
      container.services.employee.reviseSalaryPackage(ctx, DEMO_IDS.bhawani.empRahul, {
        monthlyCtcMinor: 5000000,
        effectiveFrom: '2024-01-01',
        reason: 'Invalid backdated date',
      }),
    ).rejects.toThrow(/cannot precede joining date/);

    const afterHistory = await container.services.employee.reviseSalaryPackage(
      ctx,
      DEMO_IDS.bhawani.empRahul,
      {
        monthlyCtcMinor: 4800000,
        effectiveFrom: '2026-12-18',
        reason: 'Mid-year retention increment',
      },
    );

    expect(afterHistory).toHaveLength(3);
    expect(afterHistory[0]?.monthlyCtcMinor).toBe(4800000);
    expect(afterHistory[0]?.effectiveTo).toBeNull();
    expect(afterHistory[1]?.effectiveTo).toBe('2026-12-17');
  });

  it('updates Bhawani organisation settings, creates org structures, and logs audit events', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_5' },
    );
    const { ctx: ownerCtx } = await requirePermission('org:settings:write', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const updatedSettings = await container.services.company.updateSettings(ownerCtx, {
      businessName: 'Bhawani Auto Parts & Spares Pvt. Ltd.',
      gstin: '07AABCB4821K1Z5',
      payslipPrefix: 'BAPS',
      workingDays: [1, 2, 3, 4, 5, 6],
      weeklyOffDays: [0],
      standardWorkingHoursPerDay: 9,
      attendanceIpCheckEnabled: true,
    });
    expect(updatedSettings.businessName).toBe('Bhawani Auto Parts & Spares Pvt. Ltd.');
    expect(updatedSettings.payslipPrefix).toBe('BAPS');
    expect(updatedSettings.standardWorkingHoursPerDay).toBe(9);

    const dept = await container.services.company.createDepartment(ownerCtx, {
      name: 'Logistics',
      code: 'LOG',
    });
    expect(dept.code).toBe('LOG');

    const logs = await container.services.audit.listLogs(ownerCtx, {}, { page: 1, pageSize: 20 });
    expect(logs.items.some((l) => l.action === 'ORGANISATION_SETTINGS_UPDATED')).toBe(true);
    expect(logs.items.some((l) => l.action === 'DEPARTMENT_CREATED')).toBe(true);

    // Employee role blocked from org settings or salary revisions
    const empLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p4_5c' },
    );
    const { ctx: empCtx } = await requireAuthenticatedUser({
      rawToken: empLogin.signedToken,
      container,
    });
    await expect(
      container.services.company.updateSettings(empCtx, { payslipPrefix: 'HACK' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.employee.reviseSalaryPackage(empCtx, DEMO_IDS.bhawani.empRahul, {
        monthlyCtcMinor: 9999999,
        effectiveFrom: '2026-12-20',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
