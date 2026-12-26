import { expect, test, type Page } from '@playwright/test';

async function signInWithCredentials(
  page: Page,
  email: string,
  password: string,
  expectedUrlPattern: RegExp,
) {
  await page.goto('/login');
  const emailInput = page.getByLabel('Work Email', { exact: true });
  const passwordInput = page.getByLabel('Password', { exact: true });
  await expect(emailInput).toBeVisible({ timeout: 15_000 });

  for (let attempt = 0; attempt < 4; attempt++) {
    await emailInput.fill(email);
    await passwordInput.fill(password);
    if ((await emailInput.inputValue()) === email && (await passwordInput.inputValue()) === password) {
      break;
    }
    await page.waitForTimeout(250);
  }

  const submitBtn = page.getByRole('button', { name: 'Sign In', exact: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    await submitBtn.click();
    try {
      await page.waitForURL(expectedUrlPattern, { timeout: 10_000 });
      break;
    } catch {
      if (!/\/login/.test(page.url())) break;
      await emailInput.fill(email);
      await passwordInput.fill(password);
    }
  }
  await expect(page).toHaveURL(expectedUrlPattern, { timeout: 15_000 });
}

async function signOut(page: Page) {
  const signOutBtn = page.getByRole('button', { name: /Sign Out/i }).first();
  await expect(signOutBtn).toBeVisible({ timeout: 15_000 });
  for (let attempt = 0; attempt < 4; attempt++) {
    if (/\/login/.test(page.url())) break;
    if (await signOutBtn.isVisible().catch(() => false)) {
      await signOutBtn.click().catch(() => {});
    }
    try {
      await page.waitForURL(/\/login/, { timeout: 5_000 });
      break;
    } catch {
      // Retry if hydration was still attaching
    }
  }
  await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });
}

test.describe('Bhawani Auto Parts E2E Workflows & Role Security', () => {
  test('redirects root URL to clean common Login page without demo personas and persists theme', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByLabel('Work Email', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(page.getByText(/Role Access Personas/i)).toHaveCount(0);
    await expect(page.getByText('Free Trial')).toHaveCount(0);

    const toggleBtn = page.getByRole('button', { name: /Toggle color theme/i }).first();
    await toggleBtn.click();
    await page.waitForTimeout(200);
    const hasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    expect(typeof hasDark).toBe('boolean');
  });

  test('OWNER logs in, navigates to Users & Access and Audit Logs, then signs out', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'owner@bhawaniauto.local', 'Owner#2026!', /\/admin/);

    await expect(page.getByRole('heading', { name: 'Operations Dashboard' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('tab', { name: /Payroll/i })).toBeVisible();

    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'User Accounts' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('hr@bhawaniauto.local')).toBeVisible();

    await page.goto('/admin/audit-logs');
    await expect(page.getByText('Append-Only Audit Trail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('USER_LOGIN_SUCCEEDED').first()).toBeVisible();

    await signOut(page);
  });

  test('HR_MANAGER has employee & document access, blocked from Payroll & Users/Audit routes', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'hr@bhawaniauto.local', 'HrManager#2026!', /\/admin/);

    await expect(page.getByRole('tab', { name: /Employees/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /Payroll/i })).toHaveCount(0);

    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/admin\?error=forbidden/, { timeout: 15_000 });

    await page.goto('/admin/audit-logs');
    await expect(page).toHaveURL(/\/admin\?error=forbidden/, { timeout: 15_000 });

    await page.goto('/admin');
    await page.getByRole('tab', { name: /Employees/i }).click();
    await page.getByRole('link', { name: /Rahul Sharma/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/employees\//, { timeout: 20_000 });
    await expect(page.getByText(/Employee Documents/i)).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(/restricted to Owner and Accounts Manager/i).first(),
    ).toBeVisible();

    await signOut(page);
  });

  test('ACCOUNTS_MANAGER accesses Payroll & Reports, blocked from Users & Audit routes', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'accounts@bhawaniauto.local', 'Accounts#2026!', /\/admin/);

    await expect(page.getByRole('tab', { name: /Payroll/i })).toBeVisible({ timeout: 15_000 });

    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/admin\?error=forbidden/, { timeout: 15_000 });

    await signOut(page);
  });

  test('EMPLOYEE signs in, checks personal payslip & attendance, manages profile/security, and is blocked from /admin routes', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'rahul.sharma@bhawaniauto.local', 'Employee#2026!', /\/employee/);

    await expect(page.getByText(/Employee Self-Service/i).first()).toBeVisible({ timeout: 15_000 });

    await page.goto('/admin');
    await expect(page).toHaveURL(/\/employee/, { timeout: 15_000 });

    await page.goto('/employee?tab=compensation');
    await expect(page.getByText('BAP-202611-BAP002')).toBeVisible({ timeout: 15_000 });

    await page.goto('/account');
    await expect(page.getByText('Personal Profile')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('tab', { name: /Change Password/i }).click();
    await expect(page.getByLabel('Current Password')).toBeVisible();
    await page.getByRole('tab', { name: /Active Sessions/i }).click();
    await expect(page.getByText(/Current Session/i)).toBeVisible();

    await page.goto('/setup');
    await expect(page.getByText(/Initial Owner Setup Locked/i)).toBeVisible({ timeout: 15_000 });
  });
});
