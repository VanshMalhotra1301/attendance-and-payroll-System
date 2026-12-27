import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRuntimeConfig } from '@infra/config/runtime';
import { getContainer, resetContainerForTests } from '@infra/container';
import { resetRateLimiterForTests } from '@/server/rate-limit';
import { DEMO_ACCOUNTS, DEMO_IDS } from '@infra/persistence/memory/seed';
import { POST as loginPost } from '@/app/api/v1/auth/login/route';
import { POST as logoutPost } from '@/app/api/v1/auth/logout/route';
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
  opts?: { userAgent?: string; ip?: string; rememberMe?: boolean },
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
        rememberMe: opts?.rememberMe ?? false,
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
    };
    error?: { code: string; message: string };
  };
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${config.sessionCookieName}=([^;]+)`));
  return {
    status: res.status,
    headers: res.headers,
    setCookie,
    json,
    cookie: match?.[1] ? `${config.sessionCookieName}=${match[1]}` : '',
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
    }

    // Verify all 3 sessions resolve cleanly to their exact own actor identity simultaneously
    const meResponses = await Promise.all(
      logins.map((l) =>
        meGet(
          new Request('http://localhost/api/v1/auth/me', {
            headers: { cookie: l.cookie },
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

    // Logging out Admin leaves Owner and Employee completely active
    const logoutAdmin = await logoutPost(
      new Request('http://localhost/api/v1/auth/logout', {
        method: 'POST',
        headers: { cookie: logins[1]!.cookie },
      }),
    );
    expect(logoutAdmin.status).toBe(200);

    const adminAfterLogout = await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: { cookie: logins[1]!.cookie } }),
    );
    expect(adminAfterLogout.status).toBe(401);

    for (const activeIdx of [0, 2]) {
      const stillAlive = await meGet(
        new Request('http://localhost/api/v1/auth/me', {
          headers: { cookie: logins[activeIdx]!.cookie },
        }),
      );
      expect(stillAlive.status).toBe(200);
    }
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
      rememberMe: true,
    });
    const empMobile = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password, {
      ip: '10.1.1.52',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari/604.1',
      rememberMe: false,
    });
    const empTablet = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password, {
      ip: '10.1.1.53',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0',
      rememberMe: false,
    });

    // Employee sees all 3 active device sessions and verify rememberMe flags
    const selfSessionsRes = await sessionsGet(
      new Request('http://localhost/api/v1/auth/sessions', {
        headers: { cookie: empDesktop.cookie },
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
    expect(selfSessions.data.some((s) => s.rememberMe && s.isCurrent)).toBe(true);

    // Inspect session TTL difference between rememberMe (30d) vs standard (7d)
    const desktopSession = selfSessions.data.find((s) => s.isCurrent)!;
    const mobileSession = selfSessions.data.find((s) => !s.rememberMe)!;
    const diffMs =
      new Date(desktopSession.expiresAt).getTime() - new Date(mobileSession.expiresAt).getTime();
    expect(diffMs).toBeGreaterThan(20 * 24 * 60 * 60 * 1000);

    // Admin inspects Employee detail and sees 3 active sessions, and revokes ONLY Mobile session
    const detailBeforeRes = await userDetailGet(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}`, {
        headers: { cookie: admin.cookie },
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
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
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
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: empMobile.cookie } }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: empDesktop.cookie } }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: empTablet.cookie } }),
        )
      ).status,
    ).toBe(200);

    // Employee signs out of all OTHER devices from Desktop -> Tablet becomes 401, Desktop stays 200
    const logoutOthersRes = await sessionsOtherDelete(
      new Request('http://localhost/api/v1/auth/sessions', {
        method: 'DELETE',
        headers: { cookie: empDesktop.cookie },
      }),
    );
    expect(logoutOthersRes.status).toBe(200);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: empTablet.cookie } }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: empDesktop.cookie } }),
        )
      ).status,
    ).toBe(200);

    // Admin CANNOT inspect or revoke Owner's active sessions
    const adminOnOwner = await userRevokePost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}/revoke-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ reason: 'Privilege escalation test' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(adminOnOwner.status).toBe(403);
    expect(
      (
        await meGet(
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: owner.cookie } }),
        )
      ).status,
    ).toBe(200);
  });

  it('rejects expired sessions even if token has not been manually revoked', async () => {
    const emp = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    expect(emp.status).toBe(200);

    const container = getContainer();
    const sessions = await container.repositories.identity.listSessionsForUser(
      DEMO_IDS.users.employee,
      false,
    );
    expect(sessions).toHaveLength(1);
    await container.repositories.identity.updateSession({
      ...sessions[0]!,
      expiresAt: new Date(Date.now() - 10_000),
    });

    const afterExpiry = await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: { cookie: emp.cookie } }),
    );
    expect(afterExpiry.status).toBe(401);
  });

  it('enforces self password changes, Admin password resets, RBAC boundaries, and private cache headers', async () => {
    const owner = await apiLoginAs(DEMO_ACCOUNTS[0].email, DEMO_ACCOUNTS[0].password);
    const admin = await apiLoginAs(DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const emp = await apiLoginAs(DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);

    // Admin accesses payroll runs cleanly; Employee is blocked via RBAC
    const adminPayrollRes = await payrollRunsGet(
      new Request('http://localhost/api/v1/payroll/runs', { headers: { cookie: admin.cookie } }),
    );
    expect(adminPayrollRes.status).toBe(200);

    const empPayrollRes = await payrollRunsGet(
      new Request('http://localhost/api/v1/payroll/runs', { headers: { cookie: emp.cookie } }),
    );
    expect(empPayrollRes.status).toBe(403);
    expect(empPayrollRes.headers.get('cache-control')).toContain('no-store');

    // Owner resets employee password using custom password and forces change on first login
    const resetRes = await userResetPwPost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: owner.cookie },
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
        headers: { 'content-type': 'application/json', cookie: firstLogin.cookie },
        body: JSON.stringify({ punchType: 'CHECK_IN' }),
      }),
    );
    expect(blockedPunch.status).toBe(403);

    // Employee changes own password -> rotates cookie cleanly and unblocks portal access
    const changeRes = await pwChangePost(
      new Request('http://localhost/api/v1/auth/password/change', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: firstLogin.cookie },
        body: JSON.stringify({
          currentPassword: 'CustomReset#2027!',
          newPassword: 'RahulPersonal#2028!',
          confirmPassword: 'RahulPersonal#2028!',
        }),
      }),
    );
    expect(changeRes.status).toBe(200);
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
          new Request('http://localhost/api/v1/auth/me', { headers: { cookie: firstLogin.cookie } }),
        )
      ).status,
    ).toBe(401);

    const newCookieHeader = `${config.sessionCookieName}=${rotatedCookie}`;
    const unlockedPunch = await attendancePunchPost(
      new Request('http://localhost/api/v1/attendance/punch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: newCookieHeader },
        body: JSON.stringify({ punchType: 'CHECK_IN' }),
      }),
    );
    expect([200, 201]).toContain(unlockedPunch.status);
    const firstPunchJson = (await unlockedPunch.json()) as { data: { id: string; status: string } };

    // Multiple check-ins on the same calendar date update the single attendance record instead of duplicating days
    const secondPunchSameDay = await attendancePunchPost(
      new Request('http://localhost/api/v1/attendance/punch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: newCookieHeader },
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
      new Request('http://localhost/api/v1/auth/me', { headers: { cookie: owner.cookie } }),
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
        headers: { 'content-type': 'application/json', cookie: owner.cookie },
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
        headers: { 'content-type': 'application/json', cookie: owner.cookie },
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
        headers: { cookie: owner.cookie },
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
          headers: { 'content-type': 'application/json', cookie: owner.cookie },
          body: JSON.stringify({
            payrollEntryId: entryWithBalance.id,
            amountMinor: 1000,
            paymentMethod: 'BANK_TRANSFER',
            idempotencyKey: idemKey,
          }),
        }),
      );
      const p2 = await salaryPaymentsPost(
        new Request('http://localhost/api/v1/payroll/payments', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: owner.cookie },
          body: JSON.stringify({
            payrollEntryId: entryWithBalance.id,
            amountMinor: 1000,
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
