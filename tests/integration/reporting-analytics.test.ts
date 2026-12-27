import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { getRuntimeConfig } from '@infra/config/runtime';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { middleware } from '@/middleware';
import { ReportTypeSchema } from '@shared/contracts';
import { requireEmployeeAccess, requirePermission } from '@/server/auth/guards';

describe('Phase 8 & 9 Integration: Admin Analytics, 10 Reports, Exports & Role Security', () => {
  it('computes KPIs and trends directly from service-layer data and reflects live mutations', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p8_kpi' },
    );
    const { ctx: ownerCtx } = await requirePermission('reports:payroll:read', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const beforeAnalytics = await container.services.reporting.getAdminAnalytics(ownerCtx, {
      year: 2026,
      month: 12,
      asOfDate: '2026-12-17',
    });

    expect(beforeAnalytics.organisationName).toBe('Bhawani Auto Parts Pvt. Ltd.');
    expect(beforeAnalytics.canViewPayrollMetrics).toBe(true);
    expect(beforeAnalytics.kpis.totalEmployees).toBe(3);
    expect(beforeAnalytics.kpis.presentCount).toBe(1);
    expect(beforeAnalytics.kpis.halfDayCount).toBe(1);
    expect(beforeAnalytics.kpis.monthlyAttendancePct).toBeGreaterThan(50);
    expect(beforeAnalytics.attendanceTrends.length).toBeGreaterThanOrEqual(5);
    expect(beforeAnalytics.payrollTrends.length).toBeGreaterThanOrEqual(2);
    expect(beforeAnalytics.recentActivity.length).toBeGreaterThan(0);

    await container.services.attendance.recordManualAttendance(ownerCtx, {
      employeeId: DEMO_IDS.bhawani.empRahul,
      attendanceDate: '2026-12-20',
      status: 'ABSENT',
      notes: 'Unplanned absence',
    });

    const decRun = await container.services.payroll.createAndCalculateRun(ownerCtx, {
      year: 2026,
      month: 12,
      autoCalculate: true,
    });
    const appRun = await container.services.payroll.transitionRun(ownerCtx, decRun.run.id, 'APPROVED', {
      expectedVersion: decRun.run.version,
    });
    const finRun = await container.services.payroll.transitionRun(ownerCtx, appRun.run.id, 'FINALIZED', {
      expectedVersion: appRun.run.version,
      acknowledgeWarnings: true,
    });

    const rahulEntry = finRun.entries.find((e) => e.employeeId === DEMO_IDS.bhawani.empRahul)!;
    await container.services.payroll.recordSalaryPayment(ownerCtx, {
      payrollEntryId: rahulEntry.id,
      amountMinor: 1000000,
      paymentMethod: 'NEFT_RTGS',
      referenceNumber: 'UTR-P8-PARTIAL',
    });

    const afterAnalytics = await container.services.reporting.getAdminAnalytics(ownerCtx, {
      year: 2026,
      month: 12,
      asOfDate: '2026-12-20',
    });

    expect(afterAnalytics.kpis.absentCount).toBe(1);
    expect(afterAnalytics.kpis.totalPresentDaysThisMonth).toBeGreaterThanOrEqual(1);
    expect(afterAnalytics.kpis.totalPayableSalaryMinor).toBe(finRun.run.totalNetMinor);
    expect(afterAnalytics.kpis.totalPaidSalaryMinor).toBe(1000000);
    expect(afterAnalytics.kpis.pendingSalaryPaymentsMinor).toBe(finRun.run.totalNetMinor - 1000000);
    expect(afterAnalytics.kpis.pendingSalaryPaymentsCount).toBeGreaterThanOrEqual(1);
    expect(afterAnalytics.employeeAttendanceSummary.length).toBeGreaterThanOrEqual(2);
    expect(afterAnalytics.employeePayableSummary.length).toBeGreaterThanOrEqual(2);
    expect(afterAnalytics.payrollTrends.some((t) => t.period === '2026-12')).toBe(true);
  });

  it('executes all 8 reports with date range, employee filters, search, pagination, and CSV/XLSX/PDF exports', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p8_rep' },
    );
    const { ctx: ownerCtx } = await requirePermission('reports:export', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    for (const rType of ReportTypeSchema.options) {
      const result = await container.services.reporting.runReport(ownerCtx, rType, {
        page: 1,
        pageSize: 5,
      });
      expect(result.organisationName).toBe('Bhawani Auto Parts Pvt. Ltd.');
      expect(result.columns.length).toBeGreaterThanOrEqual(5);
      expect(result.rows.length).toBeGreaterThan(0);
    }

    const page1 = await container.services.reporting.runReport(ownerCtx, 'DAILY_MONTHLY_ATTENDANCE', {
      fromDate: '2026-12-10',
      toDate: '2026-12-17',
      page: 1,
      pageSize: 3,
    });
    expect(page1.rows).toHaveLength(3);
    expect(page1.totalPages).toBeGreaterThanOrEqual(3);

    const empFiltered = await container.services.reporting.runReport(ownerCtx, 'DAILY_MONTHLY_ATTENDANCE', {
      employeeId: DEMO_IDS.bhawani.empRahul,
    });
    expect(empFiltered.rows.length).toBeGreaterThanOrEqual(1);
    expect(empFiltered.rows.every((r) => r.cells.employeeCode === 'BAP-002')).toBe(true);

    const searchFiltered = await container.services.reporting.runReport(ownerCtx, 'EMPLOYEE_ATTENDANCE', {
      search: 'Rahul',
    });
    expect(searchFiltered.rows.length).toBe(1);
    expect(String(searchFiltered.rows[0]?.cells.employeeName)).toContain('Rahul');

    const payrollReport = await container.services.reporting.runReport(ownerCtx, 'MONTHLY_PAYROLL', {});
    expect(payrollReport.columns.some((c) => c.key === 'dailySalaryMajor')).toBe(true);
    expect(payrollReport.columns.some((c) => c.key === 'attendanceSalaryMajor')).toBe(true);

    const csvExp = await container.services.reporting.exportReport(
      ownerCtx,
      'EMPLOYEE_ATTENDANCE',
      'csv',
      {},
    );
    expect(csvExp.contentType).toContain('text/csv');
    const csvText = new TextDecoder().decode(csvExp.bytes);
    expect(csvText).toContain('Bhawani Auto Parts');
    expect(csvText).toContain('BAP-002');

    const xlsxExp = await container.services.reporting.exportReport(
      ownerCtx,
      'MONTHLY_PAYROLL',
      'xlsx',
      {},
    );
    expect(xlsxExp.contentType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(xlsxExp.bytes[0]).toBe(0x50);
    expect(xlsxExp.bytes[1]).toBe(0x4b);

    const pdfExp = await container.services.reporting.exportReport(
      ownerCtx,
      'SALARY_HISTORY',
      'pdf',
      {},
    );
    expect(pdfExp.contentType).toBe('application/pdf');
    const pdfText = new TextDecoder().decode(pdfExp.bytes);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('BAP-002');
  });

  it('masks payroll metrics/reports for HR Manager and blocks EMPLOYEE accounts from all analytics & exports', async () => {
    const container = createAppContainer(createSeededInMemoryStore());
    const config = getRuntimeConfig();

    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p8_sec_e' },
    );
    const hrLogin = await container.services.auth.login(
      { email: 'hr@bhawaniauto.local', password: 'HrManager#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p8_sec_hr' },
    );

    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });
    const { ctx: hrCtx } = await requirePermission('reports:employee:read', {
      rawToken: hrLogin.signedToken,
      container,
    });

    // HR Manager analytics masks financial payroll KPIs & trends
    const hrAnalytics = await container.services.reporting.getAdminAnalytics(hrCtx, {});
    expect(hrAnalytics.canViewPayrollMetrics).toBe(false);
    expect(hrAnalytics.kpis.monthlyPayrollExpenseMinor).toBeNull();
    expect(hrAnalytics.payrollTrends).toEqual([]);

    // HR Manager cannot run or export payroll reports
    await expect(
      container.services.reporting.runReport(hrCtx, 'MONTHLY_PAYROLL', {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.reporting.exportReport(hrCtx, 'SALARY_HISTORY', 'csv', {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // HR Manager can run & export employee directory without exposing salary figures
    const empDir = await container.services.reporting.runReport(hrCtx, 'EMPLOYEE_DIRECTORY', {});
    expect(empDir.rows.length).toBeGreaterThanOrEqual(3);

    // Employee blocked from analytics, reports, exports & /admin/reports URL
    await expect(
      container.services.reporting.getAdminAnalytics(rahulCtx, {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.reporting.runReport(rahulCtx, 'DAILY_MONTHLY_ATTENDANCE', {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.reporting.exportReport(rahulCtx, 'EMPLOYEE_DIRECTORY', 'pdf', {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const resUrl = await middleware(
      new NextRequest('http://localhost:3000/admin/reports', {
        headers: { cookie: `${config.sessionCookieName}=${rahulLogin.signedToken}` },
      }),
    );
    expect(resUrl.status).toBe(307);
    expect(resUrl.headers.get('location')).toContain('/employee');
  });
});
