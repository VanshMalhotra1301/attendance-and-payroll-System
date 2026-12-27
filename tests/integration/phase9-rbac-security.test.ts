import { describe, expect, it, beforeEach } from 'vitest';
import { getRuntimeConfig } from '@infra/config/runtime';
import { resetContainerForTests } from '@infra/container';
import { DEMO_IDS } from '@infra/persistence/memory/seed';
import { resetRateLimiterForTests } from '@/server/rate-limit';
import { POST as loginPost } from '@/app/api/v1/auth/login/route';
import { GET as usersGet, POST as usersPost } from '@/app/api/v1/users/route';
import { PATCH as userPatch } from '@/app/api/v1/users/[id]/route';
import { GET as auditGet } from '@/app/api/v1/audit-logs/route';
import { GET as backupGet } from '@/app/api/v1/backups/export/route';
import { PATCH as settingsPatch } from '@/app/api/v1/company/settings/route';
import {
  GET as empGet,
  PATCH as empPatch,
} from '@/app/api/v1/employees/[id]/route';
import {
  GET as empDocsGet,
  POST as empDocsPost,
  } from '@/app/api/v1/employees/[id]/documents/route';
import { DELETE as empDocDelete } from '@/app/api/v1/employees/[id]/documents/[docId]/route';
import {
  GET as empSalaryGet,
  POST as empSalaryPost,
} from '@/app/api/v1/employees/[id]/salary-packages/route';
import { POST as manualAttendancePost } from '@/app/api/v1/attendance/manual/route';
import { POST as bulkAttendancePost } from '@/app/api/v1/attendance/bulk/route';
import { POST as leaveDecisionPost } from '@/app/api/v1/leaves/requests/[id]/decision/route';
import { POST as payrollRunsPost, GET as payrollRunsGet } from '@/app/api/v1/payroll/runs/route';
import { POST as payrollApprovePost } from '@/app/api/v1/payroll/runs/[id]/approve/route';
import { POST as payrollFinalizePost } from '@/app/api/v1/payroll/runs/[id]/finalize/route';
import { POST as paymentsPost } from '@/app/api/v1/payroll/payments/route';
import { GET as payslipsGet } from '@/app/api/v1/payroll/payslips/route';
import { GET as payslipPdfGet } from '@/app/api/v1/payroll/payslips/[id]/pdf/route';
import { GET as reportExportGet } from '@/app/api/v1/reports/[reportType]/export/route';

async function apiLogin(email: string, password: string): Promise<{ cookie: string; status: number }> {
  const config = getRuntimeConfig();
  const res = await loginPost(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.10.10.10' },
      body: JSON.stringify({ email, password }),
    }),
  );
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${config.sessionCookieName}=([^;]+)`));
  return {
    status: res.status,
    cookie: match?.[1] ? `${config.sessionCookieName}=${match[1]}` : '',
  };
}

describe('Phase 9 API Acceptance & Security Suite (Bhawani Auto Parts)', () => {
  beforeEach(() => {
    resetContainerForTests();
    resetRateLimiterForTests();
  });

  it('enforces full OWNER access, ADMIN operational scope, HTTP security headers & rate limiting', async () => {
    const owner = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');
    expect(owner.status).toBe(200);

    // Owner manages users, settings, audit logs, and read-only backup JSON snapshot
    const usersRes = await usersGet(
      new Request('http://localhost/api/v1/users', { headers: { cookie: owner.cookie } }),
    );
    expect(usersRes.status).toBe(200);
    expect(usersRes.headers.get('cache-control')).toContain('no-store');
    expect(usersRes.headers.get('vary')).toBe('Cookie');
    expect(usersRes.headers.get('x-frame-options')).toBe('DENY');

    const settingsRes = await settingsPatch(
      new Request('http://localhost/api/v1/company/settings', {
        method: 'PATCH',
        headers: { cookie: owner.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          gstin: '07AABCB4821K1Z5',
          timeFormat: '24H',
          workingDays: [1, 2, 3, 4, 5, 6],
        }),
      }),
    );
    expect(settingsRes.status).toBe(200);

    const backupRes = await backupGet(
      new Request('http://localhost/api/v1/backups/export', {
        headers: { cookie: owner.cookie },
      }),
    );
    expect(backupRes.status).toBe(200);
    expect(backupRes.headers.get('x-backup-checksum-sha256')).toHaveLength(64);
    const backupText = await backupRes.text();
    expect(backupText).not.toContain('passwordHash');

    // ADMIN succeeds on operational duties but is blocked from payroll runs, audit logs & backup export
    const admin = await apiLogin('admin@bhawaniauto.local', 'Admin#2026!');
    const adminAtt = await manualAttendancePost(
      new Request('http://localhost/api/v1/attendance/manual', {
        method: 'POST',
        headers: { cookie: admin.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          employeeId: DEMO_IDS.bhawani.empRahul,
          attendanceDate: '2026-12-23',
          status: 'PRESENT',
        }),
      }),
    );
    expect(adminAtt.status).toBe(200);

    // ADMIN can manage employees, attendance, and authorized payroll operations,
    // while strictly blocked from audit logs, full system backup export & Owner management
    const adminPayrollAllowed = await payrollRunsPost(
      new Request('http://localhost/api/v1/payroll/runs', {
        method: 'POST',
        headers: { cookie: admin.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ year: 2026, month: 12, autoCalculate: true }),
      }),
    );
    expect(adminPayrollAllowed.status).toBe(201);

    const adminAuditBlocked = await auditGet(
      new Request('http://localhost/api/v1/audit-logs', { headers: { cookie: admin.cookie } }),
    );
    expect(adminAuditBlocked.status).toBe(403);

    const adminBackupBlocked = await backupGet(
      new Request('http://localhost/api/v1/backups/export', { headers: { cookie: admin.cookie } }),
    );
    expect(adminBackupBlocked.status).toBe(403);

    const adminEditOwnerBlocked = await userPatch(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}`, {
        method: 'PATCH',
        headers: { cookie: admin.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'ADMIN' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(adminEditOwnerBlocked.status).toBe(403);
  });

  it('enforces HR_MANAGER & ACCOUNTS_MANAGER separation of duties, explicit OWNER grants & employee document security', async () => {
    const hr = await apiLogin('hr@bhawaniauto.local', 'HrManager#2026!');
    const accounts = await apiLogin('accounts@bhawaniauto.local', 'Accounts#2026!');
    const owner = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');

    // HR_MANAGER can upload safe PDF document, approve leave & mark bulk attendance, but is blocked from salary & payroll
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64');
    const docCreate = await empDocsPost(
      new Request(`http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/documents`, {
        method: 'POST',
        headers: { cookie: hr.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Aadhaar Copy',
          category: 'ID_PROOF',
          fileName: 'aadhaar.pdf',
          dataUrl: `data:application/pdf;base64,${validPdf}`,
        }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
    );
    expect(docCreate.status).toBe(201);
    const createdDoc = (await docCreate.json()) as { data: { id: string } };

    // XSS SVG document blocked on upload (422)
    const svgB64 = Buffer.from('<svg onload=alert(1)></svg>').toString('base64');
    const badDoc = await empDocsPost(
      new Request(`http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/documents`, {
        method: 'POST',
        headers: { cookie: hr.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'XSS Vector',
          category: 'OTHER',
          fileName: 'evil.svg',
          dataUrl: `data:image/svg+xml;base64,${svgB64}`,
        }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
    );
    expect(badDoc.status).toBe(422);

    // HR list documents succeeds; delete document succeeds
    const docsList = await empDocsGet(
      new Request(`http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/documents`, {
        headers: { cookie: hr.cookie },
      }),
      { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
    );
    expect(docsList.status).toBe(200);

    const docDel = await empDocDelete(
      new Request(
        `http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/documents/${createdDoc.data.id}`,
        { method: 'DELETE', headers: { cookie: hr.cookie } },
      ),
      { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul, docId: createdDoc.data.id }) },
    );
    expect(docDel.status).toBe(200);

    // HR blocked from reading salary history, revising salary, or accessing payroll runs/exports
    expect(
      (
        await empSalaryGet(
          new Request(
            `http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/salary-packages`,
            { headers: { cookie: hr.cookie } },
          ),
          { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await empSalaryPost(
          new Request(
            `http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/salary-packages`,
            {
              method: 'POST',
              headers: { cookie: hr.cookie, 'content-type': 'application/json' },
              body: JSON.stringify({ monthlyCtcMinor: 5000000, effectiveFrom: '2026-12-26' }),
            },
          ),
          { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await payrollRunsGet(
          new Request('http://localhost/api/v1/payroll/runs', { headers: { cookie: hr.cookie } }),
        )
      ).status,
    ).toBe(403);

    // HR employee read masks monthlySalaryMinor when salary read capability absent
    const empProfileByHr = await empGet(
      new Request(`http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}`, {
        headers: { cookie: hr.cookie },
      }),
      { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
    );
    expect(empProfileByHr.status).toBe(200);
    const empJson = (await empProfileByHr.json()) as {
      data: { monthlySalaryMinor: number | null };
    };
    expect(empJson.data.monthlySalaryMinor).toBeNull();

    // ACCOUNTS_MANAGER can read & revise salary, list/create payroll runs, export payroll PDF, but CANNOT edit attendance or approve leave
    expect(
      (
        await empSalaryPost(
          new Request(
            `http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}/salary-packages`,
            {
              method: 'POST',
              headers: { cookie: accounts.cookie, 'content-type': 'application/json' },
              body: JSON.stringify({
                monthlyCtcMinor: 4900000,
                effectiveFrom: '2026-12-26',
                reason: 'Accounts approved annual revision',
              }),
            },
          ),
          { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await bulkAttendancePost(
          new Request('http://localhost/api/v1/attendance/bulk', {
            method: 'POST',
            headers: { cookie: accounts.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({
              attendanceDate: '2026-12-24',
              status: 'PRESENT',
              entries: [{ employeeId: DEMO_IDS.bhawani.empRahul }],
            }),
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await leaveDecisionPost(
          new Request('http://localhost/api/v1/leaves/requests/00000000-0000-4000-8000-000000000001/decision', {
            method: 'POST',
            headers: { cookie: accounts.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({ decision: 'APPROVED', expectedVersion: 1 }),
          }),
          { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) },
        )
      ).status,
    ).toBe(403);

    // Owner explicitly grants 'attendance:manage' to Accounts Manager -> unlocks attendance editing after re-login
    const grantRes = await userPatch(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.accountsManager}`, {
        method: 'PATCH',
        headers: { cookie: owner.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          grantedPermissions: ['attendance:manage'],
          reason: 'Backup attendance coverage',
        }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.accountsManager }) },
    );
    expect(grantRes.status).toBe(200);

    // Old Accounts session invalid; re-login gets updated permissions
    expect(
      (
        await payrollRunsGet(
          new Request('http://localhost/api/v1/payroll/runs', { headers: { cookie: accounts.cookie } }),
        )
      ).status,
    ).toBe(401);

    const accountsReLogin = await apiLogin('accounts@bhawaniauto.local', 'Accounts#2026!');
    expect(
      (
        await manualAttendancePost(
          new Request('http://localhost/api/v1/attendance/manual', {
            method: 'POST',
            headers: { cookie: accountsReLogin.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({
              employeeId: DEMO_IDS.bhawani.empRahul,
              attendanceDate: '2026-12-24',
              status: 'PRESENT',
            }),
          }),
        )
      ).status,
    ).toBe(200);

    // Owner views immutable audit trail filtering by SALARY revision
    const auditSalary = await auditGet(
      new Request('http://localhost/api/v1/audit-logs?action=SALARY', {
        headers: { cookie: owner.cookie },
      }),
    );
    const auditJson = (await auditSalary.json()) as {
      data: Array<{ action: string; actorName: string | null }>;
    };
    expect(auditJson.data.some((l) => l.action.includes('SALARY_PACKAGE'))).toBe(true);
  });

  it('blocks EMPLOYEE from accessing other employees, manual attendance, admin routes, user management, and enforces login rate limits', async () => {
    const rahul = await apiLogin('rahul.sharma@bhawaniauto.local', 'Employee#2026!');

    // Employee blocked from other employee profile, salary, manual attendance, payments, users & reports export
    expect(
      (
        await empGet(
          new Request(`http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empVikram}`, {
            headers: { cookie: rahul.cookie },
          }),
          { params: Promise.resolve({ id: DEMO_IDS.bhawani.empVikram }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await empSalaryGet(
          new Request(
            `http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empVikram}/salary-packages`,
            { headers: { cookie: rahul.cookie } },
          ),
          { params: Promise.resolve({ id: DEMO_IDS.bhawani.empVikram }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await empPatch(
          new Request(`http://localhost/api/v1/employees/${DEMO_IDS.bhawani.empRahul}`, {
            method: 'PATCH',
            headers: { cookie: rahul.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({ firstName: 'Tampered', expectedVersion: 1 }),
          }),
          { params: Promise.resolve({ id: DEMO_IDS.bhawani.empRahul }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await manualAttendancePost(
          new Request('http://localhost/api/v1/attendance/manual', {
            method: 'POST',
            headers: { cookie: rahul.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({
              employeeId: DEMO_IDS.bhawani.empRahul,
              attendanceDate: '2026-12-22',
              status: 'PRESENT',
            }),
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await paymentsPost(
          new Request('http://localhost/api/v1/payroll/payments', {
            method: 'POST',
            headers: { cookie: rahul.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({
              payrollEntryId: '00000000-0000-4000-8000-000000000001',
              referenceNumber: 'UTR-HACK',
            }),
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await usersPost(
          new Request('http://localhost/api/v1/users', {
            method: 'POST',
            headers: { cookie: rahul.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({
              email: 'rogue@bhawaniauto.local',
              fullName: 'Rogue',
              role: 'OWNER',
              password: 'StrongPassword#2026!',
            }),
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await reportExportGet(
          new Request('http://localhost/api/v1/reports/MONTHLY_PAYROLL/export?format=csv', {
            headers: { cookie: rahul.cookie },
          }),
          { params: Promise.resolve({ reportType: 'MONTHLY_PAYROLL' }) },
        )
      ).status,
    ).toBe(403);

    // Owner finalizes Dec payroll via API, then verifies Rahul cannot download Vikram's payslip PDF (403 FORBIDDEN)
    const ownerForSlip = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');
    const decRunRes = await payrollRunsPost(
      new Request('http://localhost/api/v1/payroll/runs', {
        method: 'POST',
        headers: { cookie: ownerForSlip.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ year: 2026, month: 12, autoCalculate: true }),
      }),
    );
    expect(decRunRes.status).toBe(201);
    const decRunJson = (await decRunRes.json()) as {
      data: { run: { id: string; version: number } };
    };
    const appRes = await payrollApprovePost(
      new Request(`http://localhost/api/v1/payroll/runs/${decRunJson.data.run.id}/approve`, {
        method: 'POST',
        headers: { cookie: ownerForSlip.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: decRunJson.data.run.version }),
      }),
      { params: Promise.resolve({ id: decRunJson.data.run.id }) },
    );
    expect(appRes.status).toBe(200);
    const appJson = (await appRes.json()) as { data: { run: { version: number } } };
    const finRes = await payrollFinalizePost(
      new Request(`http://localhost/api/v1/payroll/runs/${decRunJson.data.run.id}/finalize`, {
        method: 'POST',
        headers: { cookie: ownerForSlip.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: appJson.data.run.version,
          acknowledgeWarnings: true,
        }),
      }),
      { params: Promise.resolve({ id: decRunJson.data.run.id }) },
    );
    expect(finRes.status).toBe(200);

    const allSlipsRes = await payslipsGet(
      new Request('http://localhost/api/v1/payroll/payslips', {
        headers: { cookie: ownerForSlip.cookie },
      }),
    );
    const allSlipsJson = (await allSlipsRes.json()) as {
      data: Array<{ id: string; employeeId: string }>;
    };
    const vikramSlip = allSlipsJson.data.find(
      (s) => s.employeeId === DEMO_IDS.bhawani.empVikram,
    )!;
    expect(vikramSlip).toBeTruthy();

    expect(
      (
        await payslipPdfGet(
          new Request(`http://localhost/api/v1/payroll/payslips/${vikramSlip.id}/pdf`, {
            headers: { cookie: rahul.cookie },
          }),
          { params: Promise.resolve({ id: vikramSlip.id }) },
        )
      ).status,
    ).toBe(403);

    // Login rate limiter triggers 429 after 15 attempts from same client/email key
    let got429 = false;
    let retryAfterHeader: string | null = null;
    for (let i = 0; i < 18; i++) {
      const res = await loginPost(
        new Request('http://localhost/api/v1/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.55' },
          body: JSON.stringify({
            email: 'bruteforce@bhawaniauto.local',
            password: 'WrongPassword#123',
          }),
        }),
      );
      if (res.status === 429) {
        got429 = true;
        retryAfterHeader = res.headers.get('retry-after');
        break;
      }
    }
    expect(got429).toBe(true);
    expect(Number(retryAfterHeader)).toBeGreaterThanOrEqual(1);
  });
});
