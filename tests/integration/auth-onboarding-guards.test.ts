import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '@shared/kernel';
import { assertMockAuthAllowed, isDemoModeAllowed } from '@infra/config/runtime';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import {
  requireAuthenticatedUser,
  requireEmployeeAccess,
  requireManagementAccess,
  requirePermission,
} from '@/server/auth/guards';

describe('Phase 3 & 9 Integration: Single-Org Auth, Role Onboarding & Centralized Guards', () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origVercelEnv = process.env.VERCEL_ENV;
  const origDemoFlag = process.env.ENABLE_DEMO_MODE;

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
    (process.env as Record<string, string | undefined>).VERCEL_ENV = origVercelEnv;
    (process.env as Record<string, string | undefined>).ENABLE_DEMO_MODE = origDemoFlag;
  });

  it('prevents demo mode and MockAuthService from running in production', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    (process.env as Record<string, string | undefined>).ENABLE_DEMO_MODE = 'true';

    expect(isDemoModeAllowed()).toBe(false);
    expect(() => assertMockAuthAllowed()).toThrow(/SECURITY_VIOLATION/);
    expect(() => createAppContainer(createSeededInMemoryStore())).toThrow(/SECURITY_VIOLATION/);

    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    (process.env as Record<string, string | undefined>).VERCEL_ENV = 'production';
    expect(isDemoModeAllowed()).toBe(false);
    expect(() => assertMockAuthAllowed()).toThrow(/SECURITY_VIOLATION/);
  });

  it('enforces centralized RBAC guards for OWNER, ADMIN & EMPLOYEE', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    // 1. Unauthenticated rejected across guards
    await expect(requireAuthenticatedUser({ rawToken: undefined, container })).rejects.toThrow(AppError);
    await expect(requireManagementAccess({ rawToken: undefined, container })).rejects.toThrow(AppError);

    // 2. Employee role checks
    const empLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'g1' },
    );

    const authUser = await requireAuthenticatedUser({ rawToken: empLogin.signedToken, container });
    expect(authUser.userId).toBe(DEMO_IDS.users.employee);
    expect(authUser.actor.role).toBe('EMPLOYEE');

    const ownAccess = await requireEmployeeAccess({
      rawToken: empLogin.signedToken,
      container,
      targetEmployeeId: DEMO_IDS.bhawani.empRahul,
    });
    expect(ownAccess.targetEmployeeId).toBe(DEMO_IDS.bhawani.empRahul);

    await expect(
      requireEmployeeAccess({
        rawToken: empLogin.signedToken,
        container,
        targetEmployeeId: DEMO_IDS.bhawani.empVikram,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      requireManagementAccess({ rawToken: empLogin.signedToken, container }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // 3. OWNER & ADMIN guards
    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'g2' },
    );
    const ownerGuard = await requirePermission('users:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });
    expect(ownerGuard.actor.role).toBe('OWNER');

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'g3' },
    );
    const adminPayrollGuard = await requirePermission('payroll:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    expect(adminPayrollGuard.actor.role).toBe('ADMIN');
    const adminAttGuard = await requirePermission('attendance:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    expect(adminAttGuard.actor.role).toBe('ADMIN');

    await expect(
      requirePermission('audit:read', { rawToken: adminLogin.signedToken, container }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      requirePermission('backup:export', { rawToken: adminLogin.signedToken, container }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('issues employee invite, links employee-to-user on acceptance, and blocks token reuse', async () => {
    const container = createAppContainer(createSeededInMemoryStore());
    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'inv_1' },
    );
    const adminPrincipal = await requirePermission('employee:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });

    const branches = await container.repositories.company.listBranches(adminPrincipal.ctx);

    const created = await container.services.employee.createEmployee(adminPrincipal.ctx, {
      employeeCode: 'BAP-099',
      firstName: 'Neha',
      lastName: 'Kapoor',
      workEmail: 'neha.kapoor@bhawaniauto.local',
      branchId: branches[0]!.id,
      employmentType: 'FULL_TIME',
      joiningDate: '2026-12-17',
      userRole: 'EMPLOYEE',
      sendInvite: true,
    });
    expect(created.inviteTokenPreview).toBeTruthy();
    const rawToken = created.inviteTokenPreview!;

    const preview = await container.services.auth.previewInvite(rawToken);
    expect(preview.email).toBe('neha.kapoor@bhawaniauto.local');
    expect(preview.organisationName).toBe('Bhawani Auto Parts Pvt. Ltd.');
    expect(preview.employeeName).toBe('Neha Kapoor');

    const accepted = await container.services.auth.acceptInvite(
      {
        token: rawToken,
        fullName: 'Neha Kapoor',
        password: 'NehaPassword#2026',
      },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'inv_2' },
    );
    expect(accepted.actor.employeeId).toBe(created.employee.id);
    expect(accepted.actor.role).toBe('EMPLOYEE');

    const empAccess = await requireEmployeeAccess({
      rawToken: accepted.signedToken,
      container,
      targetEmployeeId: created.employee.id,
    });
    expect(empAccess.targetEmployeeId).toBe(created.employee.id);

    const refreshedEmp = await container.services.employee.getEmployeeById(
      empAccess.ctx,
      created.employee.id,
    );
    expect(refreshedEmp.status).toBe('ACTIVE');

    // Invite replay must fail
    await expect(
      container.services.auth.acceptInvite(
        { token: rawToken, fullName: 'Neha Kapoor', password: 'AnotherPass#2026' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'inv_3' },
      ),
    ).rejects.toThrow(/invalid, revoked, or expired/);
  });

  it('allows OWNER to manage staff accounts, explicit permission grants & revokes stale tokens', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const ownerLogin = await container.services.auth.login(
      { email: 'owner@bhawaniauto.local', password: 'Owner#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'usr_1' },
    );
    const { ctx: ownerCtx } = await requirePermission('users:manage', {
      rawToken: ownerLogin.signedToken,
      container,
    });

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'usr_2' },
    );

    // Owner explicitly grants 'audit:read' to Admin
    const updatedUser = await container.services.auth.updateUserRoleAndPermissions(
      ownerCtx,
      DEMO_IDS.users.admin,
      {
        grantedPermissions: ['audit:read'],
        reason: 'Temporary month-end reconciliation visibility',
      },
    );
    expect(updatedUser.effectivePermissions).toContain('audit:read');

    // Prior Admin session token must be invalidated by sessionVersion bump
    await expect(
      requireAuthenticatedUser({ rawToken: adminLogin.signedToken, container }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    // Re-logging in grants new capability
    const adminRelogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'usr_3' },
    );
    expect(adminRelogin.actor.permissions).toContain('audit:read');
  });

  it('completes password reset and revokes prior active sessions', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const initialLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'pr_1' },
    );

    const reqResult = await container.services.auth.requestPasswordReset(
      'rahul.sharma@bhawaniauto.local',
      'pr_2',
    );
    expect(reqResult.devResetTokenPreview).toBeTruthy();

    await container.services.auth.confirmPasswordReset(
      reqResult.devResetTokenPreview!,
      'UpdatedRahul#2026!',
      'pr_3',
    );

    await expect(
      requireAuthenticatedUser({ rawToken: initialLogin.signedToken, container }),
    ).rejects.toThrow(AppError);

    await expect(
      container.services.auth.login(
        { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'pr_4' },
      ),
    ).rejects.toThrow(/Invalid email or password/);

    const newLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'UpdatedRahul#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'pr_5' },
    );
    expect(newLogin.actor.email).toBe('rahul.sharma@bhawaniauto.local');
  });
});
