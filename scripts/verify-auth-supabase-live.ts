import { getRuntimeConfig } from '../src/infrastructure/config/runtime';
import { getAppContainer } from '../src/infrastructure/container';
import { getPrismaClient } from '../src/infrastructure/persistence/prisma/prisma-client';
import { DEMO_IDS } from '../src/infrastructure/persistence/memory/seed';
import { requireAuthenticatedUser, requirePermission } from '../src/server/auth/guards';

async function main() {
  const config = getRuntimeConfig();
  if (config.adapterMode !== 'prisma') {
    throw new Error(`Expected ADAPTER_MODE=prisma, found ${config.adapterMode}`);
  }

  const prisma = getPrismaClient();
  const container = getAppContainer();
  const suffix = Date.now().toString().slice(-6);
  const testEmail = `auth.e2e.${suffix}@bhawaniauto.local`;
  const testCode = `BAP-T${suffix.slice(-4)}`;

  let createdEmpId: string | null = null;
  let createdUserId: string | null = null;

  try {
    // 1. Live Supabase OWNER & ADMIN logins
    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase', requestId: `live_auth_1_${suffix}` },
    );
    const ownerPrincipal = await requirePermission('users:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase', requestId: `live_auth_2_${suffix}` },
    );
    const adminPrincipal = await requirePermission('users:employees:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });

    // 2. Verify Admin cannot modify Owner on live Supabase
    let adminBlockedFromOwner = false;
    try {
      await container.services.auth.unlockUserAccount(adminPrincipal.ctx, DEMO_IDS.users.owner);
    } catch {
      adminBlockedFromOwner = true;
    }
    if (!adminBlockedFromOwner) {
      throw new Error('Admin was unexpectedly permitted to act on Owner account!');
    }

    // 3. Admin creates an ACTIVE Employee + Linked User in Supabase with temporary password
    const branches = await container.repositories.company.listBranches(adminPrincipal.ctx);
    const shifts = await container.repositories.company.listWorkShifts(adminPrincipal.ctx);

    const created = await container.services.employee.createEmployee(adminPrincipal.ctx, {
      employeeCode: testCode,
      firstName: 'AuthTest',
      lastName: 'Employee',
      workEmail: testEmail,
      phone: '+91-9811099999',
      branchId: branches[0]!.id,
      defaultShiftId: shifts[0]!.id,
      employmentType: 'FULL_TIME',
      joiningDate: '2026-12-26',
      userRole: 'EMPLOYEE',
      createUserAccount: true,
      accountStatus: 'ACTIVE',
      generateTemporaryPassword: true,
      requirePasswordChange: true,
      sendInvite: false,
    });
    createdEmpId = created.employee.id;
    createdUserId = created.linkedUserId ?? null;
    if (!created.temporaryPasswordOnce || !createdUserId) {
      throw new Error('Expected temporaryPasswordOnce and linkedUserId from PostgreSQL employee creation.');
    }

    // 4. Newly created employee signs in immediately (zero email verification!)
    const empLogin = await container.services.auth.login(
      { email: testEmail, password: created.temporaryPasswordOnce },
      { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase', requestId: `live_auth_3_${suffix}` },
    );
    if (!empLogin.actor.mustChangePassword) {
      throw new Error('Expected mustChangePassword=true on initial temp-password login.');
    }
    let mustChangeBlockedNonAuth = false;
    try {
      await requireAuthenticatedUser({
        rawToken: empLogin.signedToken,
        container,
        request: new Request('http://localhost/api/v1/employees'),
      });
    } catch {
      mustChangeBlockedNonAuth = true;
    }
    if (!mustChangeBlockedNonAuth) {
      throw new Error('Expected PASSWORD_CHANGE_REQUIRED guard to block non-auth endpoints until password is changed.');
    }

    const empPrincipal = await requireAuthenticatedUser({
      rawToken: empLogin.signedToken,
      container,
      request: new Request('http://localhost/api/v1/auth/password/change'),
    });

    // 5. Employee updates own password -> clears mustChangePassword & rotates session in Postgres
    const changed = await container.services.auth.changeOwnPassword(
      empPrincipal.ctx,
      empPrincipal.sessionId,
      {
        currentPassword: created.temporaryPasswordOnce,
        newPassword: 'LiveSupabaseUser#2026!',
        confirmPassword: 'LiveSupabaseUser#2026!',
      },
      { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase' },
    );
    if (changed.actor.mustChangePassword) {
      throw new Error('Expected mustChangePassword=false after password change.');
    }

    // Old token immediately invalidated in PostgreSQL
    let oldSessionBlocked = false;
    try {
      await requireAuthenticatedUser({ rawToken: empLogin.signedToken, container });
    } catch {
      oldSessionBlocked = true;
    }
    if (!oldSessionBlocked) {
      throw new Error('Expected prior session token to fail after password rotation.');
    }

    // 6. Test failed login lockout & Admin unlock in PostgreSQL
    for (let i = 0; i < 5; i++) {
      try {
        await container.services.auth.login(
          { email: testEmail, password: 'BadPassword#2026!' },
          { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase', requestId: `live_lock_${i}_${suffix}` },
        );
      } catch {
        // Expected 401
      }
    }
    let lockEnforced = false;
    try {
      await container.services.auth.login(
        { email: testEmail, password: 'LiveSupabaseUser#2026!' },
        { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase', requestId: `live_locked_${suffix}` },
      );
    } catch {
      lockEnforced = true;
    }
    if (!lockEnforced) {
      throw new Error('Expected account lockout to block valid credentials until Admin unlock.');
    }

    await container.services.auth.unlockUserAccount(adminPrincipal.ctx, createdUserId);
    const unlockedLogin = await container.services.auth.login(
      { email: testEmail, password: 'LiveSupabaseUser#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'verify-auth-supabase', requestId: `live_unlocked_${suffix}` },
    );
    if (unlockedLogin.actor.userId !== createdUserId) {
      throw new Error('Expected unlocked login actor userId to match created user.');
    }

    // 7. Verify activity logs & login_attempts recorded cleanly (never exposing plaintext password)
    const activity = await container.services.auth.listAuthActivity(
      ownerPrincipal.ctx,
      { userId: createdUserId },
      { page: 1, pageSize: 20 },
    );

    const latestSessions = await container.repositories.identity.listSessionsForUser(createdUserId, false);
    const logoutTargets = [
      ownerPrincipal.sessionId,
      adminPrincipal.sessionId,
      latestSessions[0]?.id,
    ].filter((id): id is string => Boolean(id));
    await Promise.all(logoutTargets.map((sessionId) => container.services.auth.logout(sessionId)));

    console.log(
      JSON.stringify(
        {
          supabaseLiveAuthVerified: true,
          adminBlockedFromOwner,
          immediateEmployeeLoginWithoutEmailVerification: true,
          mustChangeBlockedNonAuth,
          oldSessionBlockedAfterPwChange: oldSessionBlocked,
          accountLockoutAndAdminUnlockVerified: lockEnforced,
          loginAttemptsRecordedForTestUser: activity.loginAttempts.totalItems,
          passwordLeakInAttempts: JSON.stringify(activity).includes(created.temporaryPasswordOnce),
        },
        null,
        2,
      ),
    );
  } finally {
    // Archive/suspend synthetic test entities without deleting users referenced by append-only activity_logs
    const syntheticUsers = await prisma.user
      .findMany({
        where: {
          OR: [
            ...(createdUserId ? [{ id: createdUserId }] : []),
            { email: { startsWith: 'auth.e2e.', endsWith: '@bhawaniauto.local' } },
          ],
        },
        select: { id: true },
      })
      .catch(() => [] as Array<{ id: string }>);
    const syntheticUserIds = syntheticUsers.map((u) => u.id);

    if (syntheticUserIds.length > 0) {
      await prisma.userSession.deleteMany({ where: { userId: { in: syntheticUserIds } } }).catch(() => {});
      await prisma.loginAttempt.deleteMany({ where: { userId: { in: syntheticUserIds } } }).catch(() => {});
      await prisma.user
        .updateMany({
          where: { id: { in: syntheticUserIds } },
          data: { status: 'SUSPENDED', lockedUntil: null, mustChangePassword: false },
        })
        .catch(() => {});
    }

    await prisma.employee
      .updateMany({
        where: {
          OR: [
            ...(createdEmpId ? [{ id: createdEmpId }] : []),
            { workEmail: { startsWith: 'auth.e2e.', endsWith: '@bhawaniauto.local' } },
          ],
        },
        data: { status: 'TERMINATED', archivedAt: new Date() },
      })
      .catch(() => {});

    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Live Supabase auth verification FAILED:', err);
  process.exit(1);
});
