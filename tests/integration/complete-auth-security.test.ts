import { describe, expect, it, beforeEach } from 'vitest';
import { getRuntimeConfig } from '@infra/config/runtime';
import { resetContainerForTests, createAppContainer } from '@infra/container';
import { createEmptyInMemoryStore } from '@infra/persistence/memory/memory-store';
import { DEMO_IDS } from '@infra/persistence/memory/seed';
import { CryptoTotpService } from '@infra/security/totp';
import { resetRateLimiterForTests } from '@/server/rate-limit';
import { POST as loginPost } from '@/app/api/v1/auth/login/route';
import { POST as logoutPost } from '@/app/api/v1/auth/logout/route';
import { POST as mfaVerifyPost } from '@/app/api/v1/auth/mfa/verify-login/route';
import { GET as meGet, PATCH as mePatch } from '@/app/api/v1/auth/me/route';
import { POST as pwChangePost } from '@/app/api/v1/auth/password/change/route';
import { GET as sessionsGet, DELETE as sessionsOtherDelete } from '@/app/api/v1/auth/sessions/route';
import { GET as mfaGet, POST as mfaPost, DELETE as mfaDelete } from '@/app/api/v1/auth/mfa/route';
import { GET as authActivityGet } from '@/app/api/v1/auth/activity/route';
import { GET as usersGet, POST as usersPost } from '@/app/api/v1/users/route';
import {
  DELETE as userDelete,
  GET as userDetailGet,
  PATCH as userPatch,
} from '@/app/api/v1/users/[id]/route';
import { POST as userResetPwPost } from '@/app/api/v1/users/[id]/reset-password/route';
import { POST as userUnlockPost } from '@/app/api/v1/users/[id]/unlock/route';
import { POST as userRevokePost } from '@/app/api/v1/users/[id]/revoke-sessions/route';
import { GET as employeesGet, POST as employeesPost } from '@/app/api/v1/employees/route';
import { POST as resetRequestPost } from '@/app/api/v1/auth/password-reset/request/route';
import { POST as resetConfirmPost } from '@/app/api/v1/auth/password-reset/confirm/route';

async function apiLogin(
  email: string,
  password: string,
  ip = '10.20.30.40',
) {
  const config = getRuntimeConfig();
  const res = await loginPost(
    new Request('http://localhost/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-real-ip': ip,
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Edg/126.0',
      },
      body: JSON.stringify({ email, password }),
    }),
  );
  const json = (await res.json()) as {
    ok: boolean;
    data?: {
      actor?: { userId: string; role: string; mustChangePassword: boolean };
      tabToken?: string;
      mfaRequired?: boolean;
      mfaChallengeToken?: string;
    };
    error?: { code: string; message: string };
  };
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${config.sessionCookieName}=([^;]+)`));
  const cookie = match?.[1] ? `${config.sessionCookieName}=${match[1]}` : '';
  const tabToken = json.data?.tabToken ?? '';
  const headers: Record<string, string> = cookie
    ? { cookie, ...(tabToken ? { 'x-bhawani-tab': tabToken } : {}) }
    : {};
  return {
    status: res.status,
    json,
    cookie,
    tabToken,
    headers,
  };
}

describe('Complete Authentication, RBAC, Lockout, Sessions, MFA & Password Security', () => {
  beforeEach(() => {
    resetContainerForTests();
    resetRateLimiterForTests();
  });

  it('bootstraps initial OWNER once without email verification and rejects duplicate bootstrap', async () => {
    const store = createEmptyInMemoryStore();
    const container = createAppContainer(store);

    const statusBefore = await container.services.auth.getBootstrapStatus();
    expect(statusBefore.ownerInitialized).toBe(false);

    const bootstrapped = await container.services.auth.bootstrapInitialOwner(
      {
        fullName: 'Vikram Aditya Bhawani',
        email: 'founder@bhawaniauto.local',
        password: 'FounderSecure#2026!',
      },
      { ipAddress: '127.0.0.1', requestId: 'boot_1' },
    );

    expect(bootstrapped.created).toBe(true);
    expect(bootstrapped.role).toBe('OWNER');
    expect(bootstrapped.status).toBe('ACTIVE');

    // Immediate login without any email verification
    const loginRes = await container.services.auth.login(
      { email: 'founder@bhawaniauto.local', password: 'FounderSecure#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'boot_2' },
    );
    expect(loginRes.actor.role).toBe('OWNER');

    // Duplicate bootstrap blocked forever
    await expect(
      container.services.auth.bootstrapInitialOwner(
        {
          fullName: 'Attacker',
          email: 'rogue@bhawaniauto.local',
          password: 'RoguePassword#2026!',
        },
        { ipAddress: '127.0.0.1', requestId: 'boot_3' },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('creates an active employee + user account with one-time temp password, forces first-login change, and enforces Admin vs Owner bounds', async () => {
    const admin = await apiLogin('admin@bhawaniauto.local', 'Admin#2026!');
    expect(admin.status).toBe(200);

    // 1. Admin CANNOT access Owner record, promote self to OWNER, or create OWNER
    const ownerDetailBlocked = await userDetailGet(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}`, {
        headers: admin.headers,
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(ownerDetailBlocked.status).toBe(403);

    const adminCreateOwnerBlocked = await usersPost(
      new Request('http://localhost/api/v1/users', {
        method: 'POST',
        headers: { ...admin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'newowner@bhawaniauto.local',
          fullName: 'Fake Owner',
          role: 'OWNER',
          generateTemporaryPassword: true,
        }),
      }),
    );
    expect(adminCreateOwnerBlocked.status).toBe(403);

    const adminPromoteSelfBlocked = await userPatch(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.admin}`, {
        method: 'PATCH',
        headers: { ...admin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'OWNER' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.admin }) },
    );
    expect(adminPromoteSelfBlocked.status).toBe(403);

    // 2. Owner cannot suspend/demote last active OWNER
    const owner = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');
    const selfSuspendBlocked = await userPatch(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}`, {
        method: 'PATCH',
        headers: { ...owner.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'SUSPENDED' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(selfSuspendBlocked.status).toBe(422);

    // 3. Admin creates new active employee + linked account with generated temp password (no email verification!)
    const empCreateRes = await employeesPost(
      new Request('http://localhost/api/v1/employees', {
        method: 'POST',
        headers: { ...admin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          employeeCode: 'BAP-205',
          firstName: 'Karan',
          lastName: 'Malhotra',
          workEmail: 'karan.malhotra@bhawaniauto.local',
          phone: '+91-9811000205',
          branchId: DEMO_IDS.bhawani.branchHq,
          departmentId: DEMO_IDS.bhawani.deptOps,
          designationId: DEMO_IDS.bhawani.desigTech,
          employmentType: 'FULL_TIME',
          joiningDate: '2026-12-26',
          userRole: 'EMPLOYEE',
          createUserAccount: true,
          accountStatus: 'ACTIVE',
          generateTemporaryPassword: true,
          requirePasswordChange: true,
          sendInvite: false,
        }),
      }),
    );
    expect(empCreateRes.status).toBe(201);
    const empCreateJson = (await empCreateRes.json()) as {
      data: {
        employee: { id: string; status: string };
        temporaryPasswordOnce?: string;
        linkedUserId?: string;
      };
    };
    expect(empCreateJson.data.employee.status).toBe('ACTIVE');
    expect(empCreateJson.data.temporaryPasswordOnce).toBeTruthy();

    const tempPw = empCreateJson.data.temporaryPasswordOnce!;

    // Immediate login without email verification
    const karanFirstLogin = await apiLogin('karan.malhotra@bhawaniauto.local', tempPw, '10.1.1.5');
    expect(karanFirstLogin.status).toBe(200);
    expect(karanFirstLogin.json.data?.actor?.mustChangePassword).toBe(true);

    // First-login guard blocks business APIs until password changed
    const blockedPortalApi = await employeesGet(
      new Request('http://localhost/api/v1/employees', {
        headers: karanFirstLogin.headers,
      }),
    );
    expect(blockedPortalApi.status).toBe(403);

    // Missing or mismatched tab header rejects cookie even when cookie is otherwise valid
    const missingTabHeader = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: { cookie: owner.cookie },
      }),
    );
    expect(missingTabHeader.status).toBe(401);

    const wrongTabHeader = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: { cookie: owner.cookie, 'x-bhawani-tab': 'wrong-tab-token' },
      }),
    );
    expect(wrongTabHeader.status).toBe(401);

    // Employee updates password -> other devices revoked & rotated cookie/tabToken continues cleanly
    const secondDeviceLogin = await apiLogin('karan.malhotra@bhawaniauto.local', tempPw, '10.1.1.6');
    const pwChangeRes = await pwChangePost(
      new Request('http://localhost/api/v1/auth/password/change', {
        method: 'POST',
        headers: { ...karanFirstLogin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          currentPassword: tempPw,
          newPassword: 'KaranPersonal#2026!',
          confirmPassword: 'KaranPersonal#2026!',
        }),
      }),
    );
    expect(pwChangeRes.status).toBe(200);
    const pwChangeJson = (await pwChangeRes.json()) as { data: { tabToken: string } };
    const rotatedCookieMatch = (pwChangeRes.headers.get('set-cookie') ?? '').match(
      /(ap_session=[^;]+)/,
    );
    const rotatedCookie = rotatedCookieMatch?.[1] ?? '';
    expect(rotatedCookie).toBeTruthy();
    expect(pwChangeJson.data.tabToken).toBeTruthy();
    const rotatedHeaders = {
      cookie: rotatedCookie,
      'x-bhawani-tab': pwChangeJson.data.tabToken,
    };

    // Old device session is revoked (401)
    const staleDeviceCall = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: secondDeviceLogin.headers,
      }),
    );
    expect(staleDeviceCall.status).toBe(401);

    // Rotated session works & portal APIs unlocked cleanly
    const unlockedEmpApi = await employeesGet(
      new Request('http://localhost/api/v1/employees', {
        headers: rotatedHeaders,
      }),
    );
    expect(unlockedEmpApi.status).toBe(200);

    // Cannot reuse previous temp password
    const reuseRes = await pwChangePost(
      new Request('http://localhost/api/v1/auth/password/change', {
        method: 'POST',
        headers: { ...rotatedHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          currentPassword: 'KaranPersonal#2026!',
          newPassword: tempPw,
          confirmPassword: tempPw,
        }),
      }),
    );
    expect(reuseRes.status).toBe(422);
  });

  it('enforces brute-force lockout, account unlock, Admin password reset & remote session revocation', async () => {
    const unknownLogin = await apiLogin('missing@bhawaniauto.local', 'WrongPass#2026!', '10.9.9.1');
    // Fail 5 times for Rahul
    for (let i = 0; i < 5; i++) {
      const badLogin = await apiLogin('rahul.sharma@bhawaniauto.local', 'WrongPass#2026!', '10.9.9.2');
      expect(badLogin.status).toBe(401);
      // Error message identical (zero enumeration)
      expect(badLogin.json.error?.message).toBe(unknownLogin.json.error?.message);
    }

    // 6th attempt even with CORRECT password fails while locked
    const lockedGoodPw = await apiLogin('rahul.sharma@bhawaniauto.local', 'Employee#2026!', '10.9.9.3');
    expect(lockedGoodPw.status).toBe(401);

    // Admin unlocks Rahul & resets password cleanly
    const admin = await apiLogin('admin@bhawaniauto.local', 'Admin#2026!');
    const unlockRes = await userUnlockPost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}/unlock`, {
        method: 'POST',
        headers: admin.headers,
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.employee }) },
    );
    expect(unlockRes.status).toBe(200);

    const rahulAfterUnlock = await apiLogin('rahul.sharma@bhawaniauto.local', 'Employee#2026!');
    expect(rahulAfterUnlock.status).toBe(200);

    // Admin revokes all Rahul sessions -> immediately 401
    const revokeRes = await userRevokePost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}/revoke-sessions`, {
        method: 'POST',
        headers: { ...admin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Security review' }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.employee }) },
    );
    expect(revokeRes.status).toBe(200);

    const revokedCheck = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: rahulAfterUnlock.headers,
      }),
    );
    expect(revokedCheck.status).toBe(401);

    // Admin resets Rahul's password using generated temporary password
    const adminResetRes = await userResetPwPost(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.employee}/reset-password`, {
        method: 'POST',
        headers: { ...admin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'GENERATE_TEMP',
          requirePasswordChange: false,
          revokeSessions: true,
        }),
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.employee }) },
    );
    expect(adminResetRes.status).toBe(200);
    const resetJson = (await adminResetRes.json()) as {
      data: { temporaryPasswordOnce?: string };
    };
    expect(resetJson.data.temporaryPasswordOnce).toBeTruthy();

    const rahulTempLogin = await apiLogin(
      'rahul.sharma@bhawaniauto.local',
      resetJson.data.temporaryPasswordOnce!,
    );
    expect(rahulTempLogin.status).toBe(200);

    // Admin views non-Owner auth activity (does not see Owner)
    const activityRes = await authActivityGet(
      new Request('http://localhost/api/v1/auth/activity', {
        headers: admin.headers,
      }),
    );
    expect(activityRes.status).toBe(200);
  });

  it('supports profile update, device session management, optional TOTP MFA & recovery codes, and forgot/reset token security', async () => {
    const owner = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');

    // Profile self-update
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');
    const profRes = await mePatch(
      new Request('http://localhost/api/v1/auth/me', {
        method: 'PATCH',
        headers: { ...owner.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Vikram A. Bhawani',
          phone: '+91-9811000009',
          profileImageUrl: `data:image/png;base64,${validPng}`,
          profileImageFileName: 'owner.png',
        }),
      }),
    );
    expect(profRes.status).toBe(200);

    // Second tab session created -> list and revoke other tab/device
    const ownerDevice2 = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!', '10.8.8.8');
    const sessListRes = await sessionsGet(
      new Request('http://localhost/api/v1/auth/sessions', {
        headers: ownerDevice2.headers,
      }),
    );
    const sessJson = (await sessListRes.json()) as { data: Array<{ id: string; isCurrent: boolean }> };
    expect(sessJson.data.length).toBe(2);

    const revokeOthers = await sessionsOtherDelete(
      new Request('http://localhost/api/v1/auth/sessions', {
        method: 'DELETE',
        headers: ownerDevice2.headers,
      }),
    );
    expect(revokeOthers.status).toBe(200);

    const oldOwnerCheck = await meGet(
      new Request('http://localhost/api/v1/auth/me', { headers: owner.headers }),
    );
    expect(oldOwnerCheck.status).toBe(401);

    // Optional TOTP MFA lifecycle
    const beginMfa = await mfaPost(
      new Request('http://localhost/api/v1/auth/mfa', {
        method: 'POST',
        headers: { ...ownerDevice2.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'BEGIN' }),
      }),
    );
    const beginJson = (await beginMfa.json()) as {
      data: { manualSecret: string; qrSvg: string };
    };
    expect(beginJson.data.manualSecret).toBeTruthy();
    expect(beginJson.data.qrSvg).toContain('<svg');

    const totpHelper = new CryptoTotpService(getRuntimeConfig().sessionSigningSecret);
    const step = Math.floor(Date.now() / 1000 / 30);
    const validCode = totpHelper.computeStepCode(beginJson.data.manualSecret, step);

    const confirmMfa = await mfaPost(
      new Request('http://localhost/api/v1/auth/mfa', {
        method: 'POST',
        headers: { ...ownerDevice2.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'CONFIRM', code: validCode }),
      }),
    );
    expect(confirmMfa.status).toBe(200);
    const confirmJson = (await confirmMfa.json()) as {
      data: { enabled: true; recoveryCodes: string[] };
    };
    expect(confirmJson.data.recoveryCodes).toHaveLength(10);

    // Login now prompts MFA challenge without issuing cookie yet
    const challengeLogin = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');
    expect(challengeLogin.status).toBe(200);
    expect(challengeLogin.json.data?.mfaRequired).toBe(true);
    expect(challengeLogin.cookie).toBe('');

    // Complete MFA login with one-time backup recovery code
    const firstRecovery = confirmJson.data.recoveryCodes[0]!;
    const verifyRecoveryRes = await mfaVerifyPost(
      new Request('http://localhost/api/v1/auth/mfa/verify-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mfaChallengeToken: challengeLogin.json.data!.mfaChallengeToken,
          code: firstRecovery,
        }),
      }),
    );
    expect(verifyRecoveryRes.status).toBe(200);
    expect(verifyRecoveryRes.headers.get('set-cookie')).toContain('ap_session=');

    // Disable MFA cleanly
    const disableRes = await mfaDelete(
      new Request('http://localhost/api/v1/auth/mfa', {
        method: 'DELETE',
        headers: { ...ownerDevice2.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'Owner#2026!' }),
      }),
    );
    expect(disableRes.status).toBe(200);
    const mfaStatusAfter = await (
      await mfaGet(
        new Request('http://localhost/api/v1/auth/mfa', {
          headers: ownerDevice2.headers,
        }),
      )
    ).json();
    expect(mfaStatusAfter.data.isEnabled).toBe(false);

    // Forgot password & single-use reset check
    const reqReset = await resetRequestPost(
      new Request('http://localhost/api/v1/auth/password-reset/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'nonexistent@bhawaniauto.local' }),
      }),
    );
    expect(reqReset.status).toBe(200);

    const reqRealReset = await resetRequestPost(
      new Request('http://localhost/api/v1/auth/password-reset/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'rahul.sharma@bhawaniauto.local' }),
      }),
    );
    const reqJson = (await reqRealReset.json()) as {
      data: { accepted: true; devResetTokenPreview?: string };
    };
    const token = reqJson.data.devResetTokenPreview!;
    const confirmReset = await resetConfirmPost(
      new Request('http://localhost/api/v1/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, newPassword: 'RahulResetPass#2026!' }),
      }),
    );
    expect(confirmReset.status).toBe(200);

    // Reuse of same reset token must fail
    const replayReset = await resetConfirmPost(
      new Request('http://localhost/api/v1/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, newPassword: 'AnotherPass#2026!' }),
      }),
    );
    expect(replayReset.status).toBe(422);
  });

  it('creates users and employees directly with admin-supplied custom passwords without temporary password redirect, and clears session cookie on logout', async () => {
    const owner = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!');
    expect(owner.status).toBe(200);

    // 1. User creation with custom password (mustChangePassword defaults false)
    const userRes = await usersPost(
      new Request('http://localhost/api/v1/users', {
        method: 'POST',
        headers: { ...owner.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'custom.admin@bhawaniauto.local',
          fullName: 'Custom Password Admin',
          role: 'ADMIN',
          password: 'CustomAdminPass#2026!',
          generateTemporaryPassword: false,
          requirePasswordChange: false,
        }),
      }),
    );
    expect(userRes.status).toBe(201);
    const userJson = (await userRes.json()) as {
      data: { user: { mustChangePassword: boolean }; temporaryPasswordOnce?: string };
    };
    expect(userJson.data.temporaryPasswordOnce).toBeUndefined();
    expect(userJson.data.user.mustChangePassword).toBe(false);

    const customUserLogin = await apiLogin('custom.admin@bhawaniauto.local', 'CustomAdminPass#2026!');
    expect(customUserLogin.status).toBe(200);
    expect(customUserLogin.json.data?.actor?.mustChangePassword).toBe(false);

    // 2. Logout clears session in store and emits expired Set-Cookie header
    const logoutRes = await logoutPost(
      new Request('http://localhost/api/v1/auth/logout', {
        method: 'POST',
        headers: customUserLogin.headers,
      }),
    );
    expect(logoutRes.status).toBe(200);
    const logoutCookie = logoutRes.headers.get('set-cookie') ?? '';
    expect(logoutCookie).toContain('ap_session=');
    expect(logoutCookie).toContain('Max-Age=0');

    // Revoked session is rejected on /api/v1/auth/me
    const postLogoutMe = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: customUserLogin.headers,
      }),
    );
    expect(postLogoutMe.status).toBe(401);

    // 3. Employee creation with custom password (mustChangePassword defaults false)
    const empRes = await employeesPost(
      new Request('http://localhost/api/v1/employees', {
        method: 'POST',
        headers: { ...owner.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          employeeCode: 'BAP-310',
          firstName: 'Custom',
          lastName: 'Staff',
          workEmail: 'custom.staff@bhawaniauto.local',
          branchId: DEMO_IDS.bhawani.branchHq,
          employmentType: 'FULL_TIME',
          joiningDate: '2026-12-26',
          userRole: 'EMPLOYEE',
          createUserAccount: true,
          accountStatus: 'ACTIVE',
          generateTemporaryPassword: false,
          password: 'CustomStaffPass#2026!',
          requirePasswordChange: false,
          sendInvite: false,
        }),
      }),
    );
    expect(empRes.status).toBe(201);
    const empJson = (await empRes.json()) as {
      data: { temporaryPasswordOnce?: string };
    };
    expect(empJson.data.temporaryPasswordOnce).toBeUndefined();

    const empCustomLogin = await apiLogin('custom.staff@bhawaniauto.local', 'CustomStaffPass#2026!');
    expect(empCustomLogin.status).toBe(200);
    expect(empCustomLogin.json.data?.actor?.mustChangePassword).toBe(false);
  });

  it('permanently deletes users only by OWNER and ADMIN while preserving employee and audit history', async () => {
    const owner = await apiLogin('owner@bhawaniauto.local', 'Owner#2026!', '10.90.0.1');
    const admin = await apiLogin('admin@bhawaniauto.local', 'Admin#2026!', '10.90.0.2');
    const employee = await apiLogin('rahul.sharma@bhawaniauto.local', 'Employee#2026!', '10.90.0.3');

    // Create disposable ADMIN + unlinked EMPLOYEE + linked EMPLOYEE accounts
    const createDispAdminRes = await usersPost(
      new Request('http://localhost/api/v1/users', {
        method: 'POST',
        headers: { ...owner.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'disp.admin@bhawaniauto.local',
          fullName: 'Disposable Admin',
          role: 'ADMIN',
          generateTemporaryPassword: false,
          password: 'DispAdminPass#2026!',
          requirePasswordChange: false,
        }),
      }),
    );
    expect(createDispAdminRes.status).toBe(201);
    const dispAdminJson = (await createDispAdminRes.json()) as { data: { user: { id: string } } };
    const dispAdminId = dispAdminJson.data.user.id;

    const createDispEmpRes = await usersPost(
      new Request('http://localhost/api/v1/users', {
        method: 'POST',
        headers: { ...admin.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'disp.emp@bhawaniauto.local',
          fullName: 'Disposable Employee',
          role: 'EMPLOYEE',
          generateTemporaryPassword: false,
          password: 'DispEmpPass#2026!',
          requirePasswordChange: false,
        }),
      }),
    );
    expect(createDispEmpRes.status).toBe(201);
    const dispEmpJson = (await createDispEmpRes.json()) as { data: { user: { id: string } } };
    const dispEmpId = dispEmpJson.data.user.id;

    // Sign in as disposable employee so active session & actor audit history exist
    const dispEmpLogin = await apiLogin('disp.emp@bhawaniauto.local', 'DispEmpPass#2026!', '10.90.0.4');
    expect(dispEmpLogin.status).toBe(200);

    // Create employee profile + linked user account to ensure employee data survives user deletion
    const linkedEmpRes = await employeesPost(
      new Request('http://localhost/api/v1/employees', {
        method: 'POST',
        headers: { ...owner.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          employeeCode: 'BAP-311',
          firstName: 'Preserved',
          lastName: 'Worker',
          workEmail: 'preserved.worker@bhawaniauto.local',
          branchId: DEMO_IDS.bhawani.branchHq,
          employmentType: 'FULL_TIME',
          joiningDate: '2026-12-26',
          userRole: 'EMPLOYEE',
          createUserAccount: true,
          accountStatus: 'ACTIVE',
          generateTemporaryPassword: false,
          password: 'PreservedPass#2026!',
          requirePasswordChange: false,
          sendInvite: false,
        }),
      }),
    );
    expect(linkedEmpRes.status).toBe(201);
    const linkedEmpJson = (await linkedEmpRes.json()) as {
      data: { employee: { id: string }; linkedUserId?: string };
    };
    const linkedEmployeeId = linkedEmpJson.data.employee.id;
    const linkedUserId = linkedEmpJson.data.linkedUserId!;

    // EMPLOYEE is forbidden from deleting users
    const empDeleteAttempt = await userDelete(
      new Request(`http://localhost/api/v1/users/${dispEmpId}`, {
        method: 'DELETE',
        headers: employee.headers,
      }),
      { params: Promise.resolve({ id: dispEmpId }) },
    );
    expect(empDeleteAttempt.status).toBe(403);

    // ADMIN cannot delete OWNER
    const adminDeleteOwner = await userDelete(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}`, {
        method: 'DELETE',
        headers: admin.headers,
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(adminDeleteOwner.status).toBe(403);

    // Self-deletion blocked for ADMIN and OWNER
    const adminSelfDelete = await userDelete(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.admin}`, {
        method: 'DELETE',
        headers: admin.headers,
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.admin }) },
    );
    expect(adminSelfDelete.status).toBe(422);

    const ownerSelfDelete = await userDelete(
      new Request(`http://localhost/api/v1/users/${DEMO_IDS.users.owner}`, {
        method: 'DELETE',
        headers: owner.headers,
      }),
      { params: Promise.resolve({ id: DEMO_IDS.users.owner }) },
    );
    expect(ownerSelfDelete.status).toBe(422);

    // Non-existent / invalid user ID returns 404 cleanly
    const notFoundDelete = await userDelete(
      new Request('http://localhost/api/v1/users/invalid-uuid', {
        method: 'DELETE',
        headers: owner.headers,
      }),
      { params: Promise.resolve({ id: 'invalid-uuid' }) },
    );
    expect(notFoundDelete.status).toBe(404);

    // ADMIN permanently deletes an EMPLOYEE user
    const adminDeleteEmp = await userDelete(
      new Request(`http://localhost/api/v1/users/${dispEmpId}`, {
        method: 'DELETE',
        headers: admin.headers,
      }),
      { params: Promise.resolve({ id: dispEmpId }) },
    );
    expect(adminDeleteEmp.status).toBe(200);
    const adminDeleteJson = (await adminDeleteEmp.json()) as {
      data: { deletedUserId: string; email: string };
    };
    expect(adminDeleteJson.data).toEqual({
      deletedUserId: dispEmpId,
      email: 'disp.emp@bhawaniauto.local',
    });

    // Deleted user's active session is immediately rejected and login fails
    const deletedSessionMe = await meGet(
      new Request('http://localhost/api/v1/auth/me', {
        headers: dispEmpLogin.headers,
      }),
    );
    expect(deletedSessionMe.status).toBe(401);

    const deletedRelogin = await apiLogin('disp.emp@bhawaniauto.local', 'DispEmpPass#2026!', '10.90.0.4');
    expect(deletedRelogin.status).toBe(401);

    const detailAfterDelete = await userDetailGet(
      new Request(`http://localhost/api/v1/users/${dispEmpId}`, {
        headers: owner.headers,
      }),
      { params: Promise.resolve({ id: dispEmpId }) },
    );
    expect(detailAfterDelete.status).toBe(404);

    // OWNER permanently deletes disposable ADMIN and employee-linked USER
    const ownerDeleteAdmin = await userDelete(
      new Request(`http://localhost/api/v1/users/${dispAdminId}`, {
        method: 'DELETE',
        headers: owner.headers,
      }),
      { params: Promise.resolve({ id: dispAdminId }) },
    );
    expect(ownerDeleteAdmin.status).toBe(200);

    const ownerDeleteLinked = await userDelete(
      new Request(`http://localhost/api/v1/users/${linkedUserId}`, {
        method: 'DELETE',
        headers: owner.headers,
      }),
      { params: Promise.resolve({ id: linkedUserId }) },
    );
    expect(ownerDeleteLinked.status).toBe(200);

    // Users list no longer contains any of the deleted accounts
    const usersListRes = await usersGet(
      new Request('http://localhost/api/v1/users', { headers: owner.headers }),
    );
    expect(usersListRes.status).toBe(200);
    const usersListJson = (await usersListRes.json()) as { data: Array<{ id: string }> };
    const listedIds = new Set(usersListJson.data.map((u) => u.id));
    expect(listedIds.has(dispEmpId)).toBe(false);
    expect(listedIds.has(dispAdminId)).toBe(false);
    expect(listedIds.has(linkedUserId)).toBe(false);

    // Historical employee record BAP-311 remains preserved
    const empsAfterRes = await employeesGet(
      new Request('http://localhost/api/v1/employees?search=BAP-311', {
        headers: owner.headers,
      }),
    );
    expect(empsAfterRes.status).toBe(200);
    const empsAfterJson = (await empsAfterRes.json()) as {
      data: Array<{ id: string; employeeCode: string }>;
    };
    expect(empsAfterJson.data.some((e) => e.id === linkedEmployeeId && e.employeeCode === 'BAP-311')).toBe(true);

    // Append-only audit logs retain deleted actor's historical events AND log USER_ACCOUNT_DELETED
    const activityRes = await authActivityGet(
      new Request('http://localhost/api/v1/auth/activity', {
        headers: owner.headers,
      }),
    );
    expect(activityRes.status).toBe(200);
    const activityJson = (await activityRes.json()) as {
      data: {
        securityEvents: Array<{ action: string; actorUserId: string | null; entityId: string | null }>;
      };
    };
    expect(
      activityJson.data.securityEvents.some(
        (e) => e.action === 'USER_LOGIN_SUCCEEDED' && e.actorUserId === dispEmpId,
      ),
    ).toBe(true);
    expect(
      activityJson.data.securityEvents.some(
        (e) => e.action === 'USER_ACCOUNT_DELETED' && e.entityId === dispEmpId,
      ),
    ).toBe(true);
  });
});
