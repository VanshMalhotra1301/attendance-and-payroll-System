import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer, resetContainerForTests } from '@infra/container';
import { resetRateLimiterForTests } from '@/server/rate-limit';
import { DEMO_ACCOUNTS, DEMO_IDS } from '@infra/persistence/memory/seed';
import { POST as loginPost } from '@/app/api/v1/auth/login/route';
import { POST as logoutPost } from '@/app/api/v1/auth/logout/route';
import { POST as tabClosePost } from '@/app/api/v1/auth/tab-close/route';
import { GET as meGet } from '@/app/api/v1/auth/me/route';
import { POST as pwChangePost } from '@/app/api/v1/auth/password/change/route';
import { DELETE as sessionsOtherDelete, GET as sessionsGet } from '@/app/api/v1/auth/sessions/route';
import { GET as userDetailGet } from '@/app/api/v1/users/[id]/route';
import { POST as userResetPwPost } from '@/app/api/v1/users/[id]/reset-password/route';
import { POST as userRevokePost } from '@/app/api/v1/users/[id]/revoke-sessions/route';
import { GET as payrollRunsGet, POST as payrollRunsPost } from '@/app/api/v1/payroll/runs/route';
import { POST as attendancePunchPost } from '@/app/api/v1/attendance/punch/route';
import { POST as salaryPaymentsPost } from '@/app/api/v1/payroll/payments/route';
import { GET as payslipPdfGet } from '@/app/api/v1/payroll/payslips/[id]/pdf/route';

async function apiLoginAs(
  email: string,
  password: string,
  opts?: { userAgent?: string; ip?: string },
) {
  const config = getRuntimeConfig();
  const res = await loginPost(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `${opts?.ip ?? '10.10.0.10'}, 172.16.0.1`,
        'user-agent':
          opts?.userAgent ??
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({
        email,
        password,
      }),
    }),
  );
  const json = (await res.json()) as {
    ok: boolean;
    data?: {
      actor?: {
        userId: string;
        email: string;
        role: string;
        mustChangePassword: boolean;
      };
      tabToken?: string;
    };
    error?: { code: string; message: string };
  };
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${config.sessionCookieName}=([^;]+)`));
  const cookie = match?.[1] ? `${config.sessionCookieName}=${match[1]}` : '';
  const tabToken = json.data?.tabToken ?? '';
  return {
    status: res.status,
    headers: res.headers,
    setCookie,
    json,
    cookie,
    tabToken,
    authHeaders: {
      cookie,
      'x-bhawani-tab': tabToken,
    },
    rawToken: match?.[1] ?? '',
  };
}

describe('Multi-User Concurrency, Session Isolation, RBAC & DB Optimization', () => {
  beforeEach(() => {
    resetContainerForTests();
    resetRateLimiterForTests();
  });

  it('supports simultaneous independent logins across all 3 roles without cross-session interference', async () => {
    expect(DEMO_ACCOUNTS).toHaveLength(3);
    const logins = await Promise.all(
      DEMO_ACCOUNTS.map((acc, idx) =>
        apiLoginAs(acc.email, acc.password, {
          ip: `192.168.10.${20 + idx}`,
          userAgent: `BrowserAgent-${acc.role}/1.0`,
        }),
      ),
    );

    for (let i = 0; i < logins.length; i++) {
      expect(logins[i]!.status).toBe(200);
      expect(logins[i]!.json.data?.actor?.role).toBe(DEMO_ACCOUNTS[i]!.role);
      expect(logins[i]!.headers.get('cache-control')).toContain('no-store');
      expect(logins[i]!.setCookie.toLowerCase()).toContain('httponly');
      expect(logins[i]!.setCookie).not.toContain('Max-Age=');
      expect(logins[i]!.setCookie).not.toContain('Expires=');
    }

    // Verify all 3 sessions resolve cleanly to their exact own actor identity simultaneously
    const meResponses = await Promise.all(
      logins.map((l) =>
        meGet(
          new Request('http://localhost/api/v1/auth/me', {
            headers: l.authHeaders,
          }),
        ),
      ),
    );

    for (let i = 0; i < meResponses.length; i++) {
      expect(meResponses[i]!.status).toBe(200);
      const body = (await meResponses[i]!.json()) as {
        data: { profile: { email: string; role: string } };
      };
      expect(body.data.profile.email).toBe(DEMO_ACCOUNTS[i]!.email);
      expect(body.data.profile.role).toBe(DEMO_ACCOUNTS[i]!.role);
    }

    // Cookie without matching tab header is strictly rejected on server API layer (401)
    const missingTabHeaderRes = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: { cookie: logins[0]!.cookie },
      }),
    );
    expect(missingTabHeaderRes.status).toBe(401);

    const mismatchedTabHeaderRes = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: { cookie: logins[0]!.cookie, 'x-bhawani-tab': logins[1]!.tabToken },
      }),
    );
    expect(mismatchedTabHeaderRes.status).toBe(401);

    // Tab-close beacon revokes/shortens ONLY Admin's session without affecting Owner or Employee
    const tabCloseAdmin = await tabClosePost(
      new Request('http://localhost/api/v1/auth/tab-close', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: logins[1]!.cookie },
        body: JSON.stringify({ tabToken: logins[1]!.tabToken }),
      }),
    );
    expect(tabCloseAdmin.status).toBe(200);

    // After grace window elapses, closing tab's session is expired while Owner and Employee stay active
    const container = getContainer();
    const adminSessions = await container.repositories.identity.listSessionsForUser(
      DEMO_IDS.users.admin,
      false,
    );
    expect(adminSessions[0]!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10_000);
    await container.repositories.identity.updateSession({
      ...adminSessions[0]!,
      expiresAt: new Date(Date.now() - 1000),
    });

    const adminAfterClose = await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: logins[1]!.authHeaders }),
    );
    expect(adminAfterClose.status).toBe(401);

    for (const activeIdx of [0, 2]) {
      const stillAlive = await meGet(
        new Request('http://localhost/api/v1/auth/me', {
          headers: logins[activeIdx]!.authHeaders,
        }),
      );
      expect(stillAlive.status).toBe(200);
    }

    // Explicit logout on Owner revokes Owner immediately while Employee stays active
    const logoutOwner = await logoutPost(
      new Request('http://localhost/api/v1/auth/logout', {
        method: 'POST',
        headers: logins[0]!.authHeaders,
      }),
    );
    expect(logoutOwner.status).toBe(200);
    expect(
      (await meGet(new Request('http://localhost/api/v1/auth/me', { headers: logins[0]!.authHeaders })))
        .status,
    ).toBe(401);
    expect(
      (await meGet(new Request('http://localhost/api/v1/auth/me', { headers: logins[2]!.authHeaders })))
        .status,
    ).toBe(200);
  });

  it('allows multiple active sessions per user, supports logout-all-other-devices, and lets Owner/Admin revoke an individual employee session', async () => {
    const owner = await apiLoginAs(DEMO_ACCOUNTS[0].email, DEMO_ACCOUNTS[0].password, {
      ip: '10.1.1.1',
    });
    const admin = await apiLoginAs(DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password, {
      ip: '10.1.1.2',
    });

    const empDesktop = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password, {
      ip: '10.1.1.51',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/126.0',
    });
    const empMobile = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password, {
      ip: '10.1.1.52',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari/604.1',
    });
    const empTablet = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password, {
      ip: '10.1.1.53',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0',
    });

    // Employee sees all 3 active tab sessions and verifies Remember Me is permanently disabled
    const selfSessionsRes = await sessionsGet(
      new Request('http://localhost/api/v1/auth/sessions', {
        headers: empDesktop.authHeaders,
      }),
    );
    const selfSessions = (await selfSessionsRes.json()) as {
      data: Array<{
        id: string;
        rememberMe: boolean;
        isCurrent: boolean;
        expiresAt: string;
      }>;
    };
    expect(selfSessions.data).toHaveLength(3);
    expect(selfSessions.data.every((s) => s.rememberMe === false)).toBe(true);
    expect(selfSessions.data.some((s) => s.isCurrent)).toBe(true);

    // Admin inspects Employee detail and sees 3 active sessions, and revokes ONLY Mobile session
    const detailBeforeRes = await userDetailGet(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}`, {
        headers: admin.authHeaders,
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.employee }) },
    );
    expect(detailBeforeRes.status).toBe(200);
    const detailBefore = (await detailBeforeRes.json()) as {
      data: { activeSessions: Array<{ id: string; ipAddress: string | null }> };
    };
    expect(detailBefore.data.activeSessions).toHaveLength(3);
    const mobileTarget = detailBefore.data.activeSessions.find(
      (s) => s.ipAddress === '10.1.1.52',
    )!;

    const singleRevokeRes = await userRevokePost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}/revoke-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...admin.authHeaders },
        body: JSON.stringify({ sessionId: mobileTarget.id, reason: 'Lost phone' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.employee }) },
    );
    expect(singleRevokeRes.status).toBe(200);
    const singleRevokeJson = (await singleRevokeRes.json()) as { data: { revokedAll: boolean } };
    expect(singleRevokeJson.data.revokedAll).toBe(false);

    // Mobile cookie is now blocked (401), while Desktop & Tablet remain valid (200)
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: empMobile.authHeaders }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: empDesktop.authHeaders }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: empTablet.authHeaders }),
        )
      ).status,
    ).toBe(200);

    // Employee signs out of all OTHER devices from Desktop -> Tablet becomes 401, Desktop stays 200
    const logoutOthersRes = await sessionsOtherDelete(
      new Request('http://localhost/api/v1/auth/sessions', {
        method: 'DELETE',
        headers: empDesktop.authHeaders,
      }),
    );
    expect(logoutOthersRes.status).toBe(200);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: empTablet.authHeaders }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: empDesktop.authHeaders }),
        )
      ).status,
    ).toBe(200);

    // Admin CANNOT inspect or revoke Owner's active sessions
    const adminOnOwner = await userRevokePost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}/revoke-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...admin.authHeaders },
        body: JSON.stringify({ reason: 'Privilege escalation test' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(adminOnOwner.status).toBe(403);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: owner.authHeaders }),
        )
      ).status,
    ).toBe(200);
  });

  it('rejects expired and idle-timed-out sessions even if token has not been manually revoked', async () => {
    const emp = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    expect(emp.status).toBe(200);

    const container = getContainer();
    const sessions = await container.repositories.identity.listSessionsForUser(
      DEMO_IDS.users.employee,
      false,
    );
    expect(sessions).toHaveLength(1);

    // Idle timeout rejection (> 30 min idle)
    await container.repositories.identity.updateSession({
      ...sessions[0]!,
      lastSeenAt: new Date(Date.now() - 31 * 60_000),
    });
    const afterIdle = await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: emp.authHeaders }),
    );
    expect(afterIdle.status).toBe(401);

    // Absolute expiry rejection
    const emp2 = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    const sessions2 = await container.repositories.identity.listSessionsForUser(
      DEMO_IDS.users.employee,
      false,
    );
    await container.repositories.identity.updateSession({
      ...sessions2[0]!,
      expiresAt: new Date(Date.now() - 10_000),
    });

    const afterExpiry = await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: emp2.authHeaders }),
    );
    expect(afterExpiry.status).toBe(401);
  });

  it('enforces self password changes, Admin password resets, RBAC boundaries, and private cache headers', async () => {
    const owner = await apiLoginAs(DEMO_ACCOUNTS[0].email, DEMO_ACCOUNTS[0].password);
    const admin = await apiLoginAs(DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const emp = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);

    // Admin accesses payroll runs cleanly; Employee is blocked via RBAC
    const adminPayrollRes = await payrollRunsGet(
      new Request('http://localhost/api/v1/payroll/runs', { headers: admin.authHeaders }),
    );
    expect(adminPayrollRes.status).toBe(200);

    const empPayrollRes = await payrollRunsGet(
      new Request('http://localhost/api/v1/payroll/runs', { headers: emp.authHeaders }),
    );
    expect(empPayrollRes.status).toBe(403);
    expect(empPayrollRes.headers.get('cache-control')).toContain('no-store');

    // Owner resets employee password using custom password and forces change on first login
    const resetRes = await userResetPwPost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...owner.authHeaders },
        body: JSON.stringify({
          mode: 'SET_PASSWORD',
          newPassword: 'CustomReset#2027!',
          requirePasswordChange: true,
          revokeSessions: true,
        }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.employee }) },
    );
    expect(resetRes.status).toBe(200);

    // Employee immediately logs in (zero email verification) with mustChangePassword=true
    const firstLogin = await apiLoginAs(DEMO_ACCOUNTS[2].email, 'CustomReset#2027!');
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.json.data?.actor?.mustChangePassword).toBe(true);

    // Portal non-auth endpoint blocks until password changed
    const blockedPunch = await attendancePunchPost(
      new Request('http://localhost/api/v1/attendance/punch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...firstLogin.authHeaders },
        body: JSON.stringify({ punchType: 'CHECK_IN' }),
      }),
    );
    expect(blockedPunch.status).toBe(403);

    // Employee changes own password -> rotates cookie cleanly and unblocks portal access
    const changeRes = await pwChangePost(
      new Request('http://localhost/api/v1/auth/password/change', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...firstLogin.authHeaders },
        body: JSON.stringify({
          currentPassword: 'CustomReset#2027!',
          newPassword: 'RahulPersonal#2028!',
          confirmPassword: 'RahulPersonal#2028!',
        }),
      }),
    );
    expect(changeRes.status).toBe(200);
    const changeJson = (await changeRes.json()) as { data: { tabToken: string } };
    const config = getRuntimeConfig();
    const rotatedCookie =
      changeRes.headers
        .get('set-cookie')
        ?.match(new RegExp(`${config.sessionCookieName}=([^;]+)`))?.[1] ?? '';
    expect(rotatedCookie.length).toBeGreaterThan(20);

    // Old first-login token was revoked when password changed
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: firstLogin.authHeaders }),
        )
      ).status,
    ).toBe(401);

    const newAuthHeaders = {
      cookie: `${config.sessionCookieName}=${rotatedCookie}`,
      'x-bhawani-tab': changeJson.data.tabToken,
    };
    const unlockedPunch = await attendancePunchPost(
      new Request('http://localhost/api/v1/attendance/punch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...newAuthHeaders },
        body: JSON.stringify({ punchType: 'CHECK_IN' }),
      }),
    );
    expect([200, 201]).toContain(unlockedPunch.status);
    const firstPunchJson = (await unlockedPunch.json()) as { data: { id: string; status: string } };

    // Multiple check-ins on the same calendar date update the single attendance record instead of duplicating days
    const secondPunchSameDay = await attendancePunchPost(
      new Request('http://localhost/api/v1/attendance/punch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...newAuthHeaders },
        body: JSON.stringify({ punchType: 'CHECK_IN' }),
      }),
    );
    expect([200, 201]).toContain(secondPunchSameDay.status);
    const secondPunchJson = (await secondPunchSameDay.json()) as {
      data: { id: string; status: string };
    };
    expect(secondPunchJson.data.id).toBe(firstPunchJson.data.id);
    expect(secondPunchJson.data.status).toBe('PRESENT');
  });

  it('uses single-join session lookup, batched payroll queries (no N+1 loops), duplicate/idempotency guards, and private binary cache headers', async () => {
    const owner = await apiLoginAs(DEMO_ACCOUNTS[0].email, DEMO_ACCOUNTS[0].password);
    const container = getContainer();

    // 1) Verify resolveSessionContext uses findSessionWithUserById once instead of separate session+user queries
    const findSessionWithUserSpy = vi.spyOn(
      container.repositories.identity,
      'findSessionWithUserById',
    );
    const findSessionByIdSpy = vi.spyOn(container.repositories.identity, 'findSessionById');
    const findUserByIdSpy = vi.spyOn(container.repositories.identity, 'findUserById');

    await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: owner.authHeaders }),
    );
    expect(findSessionWithUserSpy).toHaveBeenCalledTimes(1);
    expect(findSessionByIdSpy).toHaveBeenCalledTimes(0);
    // Only 1 findUserById in getMyAccountProfile, zero in resolveSessionContext
    expect(findUserByIdSpy).toHaveBeenCalledTimes(1);

    // 2) Verify PayrollRun recalculation & finalization batch packages/entries cleanly without per-employee N+1 queries
    const batchPackagesSpy = vi.spyOn(
      container.repositories.employee,
      'listEffectiveSalaryPackagesMap',
    );
    const perEmpPackageSpy = vi.spyOn(
      container.repositories.employee,
      'findEffectiveSalaryPackage',
    );

    const createRunRes = await payrollRunsPost(
      new Request('http://localhost/api/v1/payroll/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...owner.authHeaders },
        body: JSON.stringify({ year: 2027, month: 3 }),
      }),
    );
    expect(createRunRes.status).toBe(201);
    expect(batchPackagesSpy).toHaveBeenCalledTimes(1);
    expect(perEmpPackageSpy).toHaveBeenCalledTimes(0);

    // Duplicate payroll run for same period is rejected cleanly
    const dupRunRes = await payrollRunsPost(
      new Request('http://localhost/api/v1/payroll/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...owner.authHeaders },
        body: JSON.stringify({ year: 2027, month: 3 }),
      }),
    );
    expect(dupRunRes.status).toBe(409);

    // Verify private cache headers on PDF payslip download and idempotent payment handling
    const principal = await container.services.auth.resolveSessionContext(
      owner.rawToken,
      'test_perf_1',
    );
    const runs = await container.services.payroll.listRuns(principal!.context, {
      page: 1,
      pageSize: 10,
    });
    const seededFinalizedRun = runs.items.find((r) => r.status === 'FINALIZED' || r.status === 'PAID');
    expect(seededFinalizedRun).toBeDefined();

    const detail = await container.services.payroll.getRunDetail(
      principal!.context,
      seededFinalizedRun!.id,
    );
    const payslips = await container.services.payroll.listPayslips(principal!.context, {
      page: 1,
      pageSize: 10,
    });
    expect(payslips.items.length).toBeGreaterThan(0);
    const pdfRes = await payslipPdfGet(
      new Request(`http://localhost/api/v1/payroll/payslips/${payslips.items[0]!.id}/pdf`, {
        headers: owner.authHeaders,
      }),
      { params: Promise.resolve({ id: payslips.items[0]!.id }) },
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('cache-control')).toBe(
      'private, no-store, no-cache, must-revalidate, max-age=0',
    );
    expect(pdfRes.headers.get('vary')).toBe('Cookie');

    // Verify idempotency key prevents double payment even when sent twice
    const entryWithBalance = detail.entries.find((e) => e.remainingAmountMinor > 0);
    if (entryWithBalance) {
      const idemKey = 'idem_pay_test_001';
      const p1 = await salaryPaymentsPost(
        new Request('http://localhost/api/v1/payroll/payments', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...owner.authHeaders },
          body: JSON.stringify({
            payrollEntryId: entryWithBalance.id,
            amountMinor: 1000,
            paymentDate: '2026-12-20',
            paymentMethod: 'BANK_TRANSFER',
            idempotencyKey: idemKey,
          }),
        }),
      );
      const p2 = await salaryPaymentsPost(
        new Request('http://localhost/api/v1/payroll/payments', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...owner.authHeaders },
          body: JSON.stringify({
            payrollEntryId: entryWithBalance.id,
            amountMinor: 1000,
            paymentDate: '2026-12-20',
            paymentMethod: 'BANK_TRANSFER',
            idempotencyKey: idemKey,
          }),
        }),
      );
      expect(p1.status).toBe(201);
      expect(p2.status).toBe(201);
      const j1 = (await p1.json()) as { data: { id: string } };
      const j2 = (await p2.json()) as { data: { id: string } };
      expect(j1.data.id).toBe(j2.data.id);
    }
  });
});
