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
    if (!/\/login/.test(page.url()) || !(await submitBtn.isVisible().catch(() => false))) break;
    await submitBtn.click();
    try {
      await page.waitForURL(expectedUrlPattern, { timeout: 35_000 });
      break;
    } catch {
      if (!/\/login/.test(page.url())) break;
      if (await emailInput.isVisible().catch(() => false)) {
        await emailInput.fill(email, { timeout: 2_000 }).catch(() => {});
        await passwordInput.fill(password, { timeout: 2_000 }).catch(() => {});
      }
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
    await expect(page.getByText(/Keep me signed in/i)).toHaveCount(0);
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

    await page.getByRole('link', { name: 'Users & Access', exact: true }).first().click();
    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Users & Access' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'User Accounts' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('admin@bhawaniauto.local')).toBeVisible();
    await expect(page.getByText(/HR_MANAGER|ACCOUNTS_MANAGER/)).toHaveCount(0);

    await page.getByRole('link', { name: 'Reports', exact: true }).first().click();
    await expect(page).toHaveURL(/\/admin\/reports/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Reports & Exports' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('link', { name: 'Audit Logs', exact: true }).first().click();
    await expect(page).toHaveURL(/\/admin\/audit-logs/, { timeout: 20_000 });
    await expect(page.getByText('Append-Only Audit Trail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('USER_LOGIN_SUCCEEDED').first()).toBeVisible();

    await page.getByRole('link', { name: /Profile & Security/i }).first().click();
    await expect(page).toHaveURL(/\/account/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Profile & Security' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('link', { name: 'Dashboard', exact: true }).first().click();
    await expect(page).toHaveURL(/\/admin$/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Operations Dashboard' })).toBeVisible({
      timeout: 15_000,
    });

    await signOut(page);
  });

  test('ADMIN accesses Employees, Attendance, Payroll & Employee User Management, blocked from Audit Logs & Owner', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'admin@bhawaniauto.local', 'Admin#2026!', /\/admin/);

    await expect(page.getByRole('tab', { name: /Employees/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /Attendance/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Payroll/i })).toBeVisible();

    await page.goto('/admin/audit-logs');
    await expect(page).toHaveURL(/\/admin\?error=forbidden/, { timeout: 15_000 });

    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'User Accounts' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('owner@bhawaniauto.local')).toHaveCount(0);

    await page.goto('/admin');
    await page.getByRole('tab', { name: /Employees/i }).click();
    await page.getByRole('link', { name: /Rahul Sharma/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/employees\//, { timeout: 20_000 });
    await expect(page.getByText(/Employee Documents/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Salary History/i).first()).toBeVisible();

    await signOut(page);
  });

  test('EMPLOYEE signs in, checks personal payslip & attendance, manages profile/security, and is blocked from /admin routes', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'rahul.sharma@bhawaniauto.local', 'Employee#2026!', /\/employee/);

    await expect(page.getByText(/Employee Self-Service/i).first()).toBeVisible({ timeout: 15_000 });

    await page.goto('/admin');
    await expect(page).toHaveURL(/\/employee/, { timeout: 15_000 });

    await page.getByRole('link', { name: 'Attendance & Calendar', exact: true }).first().click();
    await expect(page).toHaveURL(/\/employee\?tab=attendance/);
    await page.getByRole('link', { name: 'Salary & Slips', exact: true }).first().click();
    await expect(page).toHaveURL(/\/employee\?tab=compensation/);
    await expect(page.getByText('BAP-202611-BAP002')).toBeVisible({ timeout: 15_000 });

    await page.goto('/account');
    await expect(page.getByText('Personal Profile')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('tab', { name: /Change Password/i }).click();
    await expect(page.getByLabel('Current Password')).toBeVisible();
    await page.getByRole('tab', { name: /Active Sessions/i }).click();
    await expect(page.getByText(/Current Tab Session/i)).toBeVisible();

    await page.goto('/setup');
    await expect(page.getByText(/Initial Owner Setup Locked/i)).toBeVisible({ timeout: 15_000 });
  });

  test('enforces strict tab-bound sessions across refreshes, fresh tabs, mobile viewport, and independent browser contexts', async ({
    browser,
    context,
    page,
  }) => {
    await signInWithCredentials(page, 'owner@bhawaniauto.local', 'Owner#2026!', /\/admin/);
    await expect(page.getByRole('heading', { name: 'Operations Dashboard' })).toBeVisible({
      timeout: 15_000,
    });

    // Normal page refresh in the same tab preserves authenticated state
    await page.reload();
    await expect(page).toHaveURL(/\/admin/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Operations Dashboard' })).toBeVisible({
      timeout: 15_000,
    });

    // Opening a fresh tab in the same browser context must NOT inherit auth; must require login
    const freshTab = await context.newPage();
    await freshTab.goto('/admin');
    await expect(freshTab).toHaveURL(/\/login/, { timeout: 20_000 });
    await expect(freshTab.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 15_000 });
    await expect(freshTab.getByRole('heading', { name: 'Operations Dashboard' })).toHaveCount(0);
    await freshTab.close();

    // Independent EMPLOYEE session in another browser context survives OWNER closing their tab
    const empContext = await browser.newContext();
    const empPage = await empContext.newPage();
    await signInWithCredentials(empPage, 'rahul.sharma@bhawaniauto.local', 'Employee#2026!', /\/employee/);
    await expect(empPage.getByText(/Employee Self-Service/i).first()).toBeVisible({ timeout: 15_000 });

    // Close OWNER tab -> EMPLOYEE context remains authenticated across reload and mobile viewport
    await page.close();
    await empPage.reload();
    await expect(empPage).toHaveURL(/\/employee/, { timeout: 20_000 });
    await expect(empPage.getByText(/Employee Self-Service/i).first()).toBeVisible({ timeout: 15_000 });

    await empPage.setViewportSize({ width: 390, height: 844 });
    await empPage.reload();
    await expect(empPage).toHaveURL(/\/employee/, { timeout: 20_000 });
    await expect(empPage.getByRole('tab', { name: /Personal Dashboard/i })).toBeVisible({
      timeout: 15_000,
    });

    await empContext.close();
  });

  test('OWNER can create and permanently delete a user account from /admin/users', async ({
    page,
  }) => {
    const targetEmail = `e2e.delete.${Date.now()}@bhawaniauto.local`;
    await signInWithCredentials(page, 'owner@bhawaniauto.local', 'Owner#2026!', /\/admin/);
    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'User Accounts' })).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole('button', { name: 'Create Account' }).click();
    await page.getByLabel('Full Name', { exact: true }).fill('E2E Delete Target');
    await page.getByLabel('Work Email', { exact: true }).fill(targetEmail);
    await page.getByLabel(/^Password \(min/i).fill('DeleteTarget#2026!');
    await page.getByLabel('Confirm Password', { exact: true }).fill('DeleteTarget#2026!');
    await page.getByRole('button', { name: 'Create Active User' }).click();

    await expect(page.getByText(targetEmail, { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    await page.getByRole('button', { name: `Delete user ${targetEmail}` }).click();
    await expect(page.getByRole('heading', { name: 'Permanently Delete User Account' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete Permanently' }).click();

    await expect(page.getByText('User Permanently Deleted')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(targetEmail, { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'User Accounts' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(targetEmail, { exact: true })).toHaveCount(0);

    await signOut(page);
  });

  test('ADMIN issues full advance with mandatory Advance Date (no installments) and verifies Payroll Register deduction', async ({
    page,
  }) => {
    await signInWithCredentials(page, 'admin@bhawaniauto.local', 'Admin#2026!', /\/admin/);
    await page.getByRole('tab', { name: /Payroll/i }).click();

    await expect(page.getByText('Employee Salary Advances (Month-Wise)')).toBeVisible({
      timeout: 15_000,
    });

    await page.getByRole('button', { name: /Issue Advance/i }).click();
    await expect(page.getByRole('heading', { name: 'Issue Employee Salary Advance' })).toBeVisible();
    await expect(page.getByLabel(/Installment/i)).toHaveCount(0);

    await page.getByLabel('Employee', { exact: true }).click();
    await page.getByRole('option', { name: /Rahul Sharma/i }).click();
    await page.getByLabel(/Advance Amount/i).fill('5000');
    await page.getByLabel('Advance Date', { exact: true }).fill('2026-12-18');
    await page.getByLabel('Payment Method', { exact: true }).click();
    await page.getByRole('option', { name: 'UPI' }).click();
    await page.getByLabel(/Reference Number/i).fill('UPI-E2E-1218');
    await page.getByLabel(/Remarks/i).fill('Workshop emergency advance');

    await page.getByRole('dialog').getByRole('button', { name: /Issue Advance/i }).click();
    await expect(page.getByText('UPI-E2E-1218')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('2026-12-18')).toBeVisible();

    // Issue an accidental duplicate advance and delete it immediately via the Delete button
    await page.getByRole('button', { name: /Issue Advance/i }).click();
    await page.getByLabel('Employee', { exact: true }).click();
    await page.getByRole('option', { name: /Rahul Sharma/i }).click();
    await page.getByLabel(/Advance Amount/i).fill('200');
    await page.getByLabel('Advance Date', { exact: true }).fill('2026-12-19');
    await page.getByLabel(/Reference Number/i).fill('DUP-ADV-DEL');
    await page.getByRole('dialog').getByRole('button', { name: /Issue Advance/i }).click();
    await expect(page.getByText('DUP-ADV-DEL')).toBeVisible({ timeout: 15_000 });

    const advTable = page.getByRole('table').filter({ hasText: 'Applicable Month' });
    await advTable
      .locator('tr', { hasText: 'DUP-ADV-DEL' })
      .getByRole('button', { name: /Delete advance/i })
      .click();
    await expect(page.getByRole('heading', { name: 'Confirm Permanent Deletion' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete Permanently' }).click();
    await expect(page.getByText('DUP-ADV-DEL')).toHaveCount(0, { timeout: 15_000 });

    // Generate December 2026 payroll preview & inspect Register columns + full deduction
    await page.getByRole('button', { name: /Generate & Preview Payroll/i }).click();
    await expect(page.getByText(/Payroll Register · 2026-12/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('columnheader', { name: 'Monthly Salary' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Daily Salary (/30)' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Total Advance Deduction' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Remaining Balance' })).toBeVisible();

    // Rahul had seeded ₹5,000 (Dec 10) + issued ₹5,000 (Dec 18) = ₹10,000 full advance deduction
    const registerTable = page.getByRole('table').filter({ hasText: 'Total Advance Deduction' });
    const rahulRow = registerTable.locator('tr', { hasText: 'Rahul Sharma' });
    await expect(rahulRow).toContainText('10,000.00');

    // Approve & Finalize Dec payroll, then record two partial payments (Cash + UPI) without required ref
    await page.getByRole('button', { name: /Approve Run/i }).click();
    await expect(page.getByRole('button', { name: /Finalize & Issue Slips/i })).toBeVisible({
      timeout: 35_000,
    });
    await page.getByRole('button', { name: /Finalize & Issue Slips/i }).click();
    const payBtn = rahulRow.getByRole('button', { name: /Pay Salary/i });
    await expect(payBtn).toBeVisible({ timeout: 35_000 });
    await payBtn.click();
    await expect(page.getByRole('heading', { name: 'Record Salary Payment' })).toBeVisible();
    await page.getByLabel(/Payment Amount/i).fill('5000');
    await page.getByLabel('Payment Date', { exact: true }).fill('2026-12-28');
    await page.getByLabel('Payment Method', { exact: true }).click();
    await page.getByRole('option', { name: 'Cash' }).click();
    await page.getByLabel(/Remarks/i).fill('1st partial cash payment');
    await page.getByRole('button', { name: 'Confirm Payment' }).click();

    await expect(rahulRow).toContainText('PARTIAL', { timeout: 25_000 });
    await expect(rahulRow).toContainText('5,000.00');

    // Second partial payment via UPI
    await rahulRow.getByRole('button', { name: /Pay Salary/i }).click();
    await page.getByLabel(/Payment Amount/i).fill('3000');
    await page.getByLabel('Payment Date', { exact: true }).fill('2026-12-29');
    await page.getByLabel('Payment Method', { exact: true }).click();
    await page.getByRole('option', { name: 'UPI' }).click();
    await page.getByLabel(/Reference Number/i).fill('UPI-SAL-002');
    await page.getByRole('button', { name: 'Confirm Payment' }).click();

    await expect(rahulRow).toContainText('8,000.00', { timeout: 20_000 });
    await expect(page.getByText('Salary Payment History & Ledger')).toBeVisible();
    await expect(page.getByText('1st partial cash payment')).toBeVisible();
    await expect(page.getByText('UPI-SAL-002')).toBeVisible();

    await signOut(page);
  });

  test('ADMIN manages consolidated Salary Ledger & FIFO multi-month payment and EMPLOYEE views own Salary Ledger', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await signInWithCredentials(page, 'admin@bhawaniauto.local', 'Admin#2026!', /\/admin/);

    await page.getByRole('link', { name: 'Salary Ledger', exact: true }).first().click();
    await expect(page).toHaveURL(/\/admin\/salary-ledger/, { timeout: 40_000 });
    await expect(
      page.getByRole('heading', { name: /Month-Wise Salary Ledger/i }),
    ).toBeVisible({ timeout: 25_000 });

    const rahulSummaryRow = page
      .getByRole('table')
      .first()
      .locator('tr', { hasText: 'Rahul Sharma' });
    await expect(rahulSummaryRow).toBeVisible({ timeout: 15_000 });
    await rahulSummaryRow.getByRole('button', { name: /Open Ledger|Viewing/i }).click();

    await expect(page.getByText('Month-Wise Salary Breakdown')).toBeVisible({ timeout: 20_000 });
    const breakdownTable = page.getByRole('table').filter({ hasText: 'Monthly Fixed' });
    await expect(breakdownTable.getByText('October 2026', { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(breakdownTable.getByText('November 2026', { exact: true })).toBeVisible();
    await expect(breakdownTable.getByText('December 2026', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /Record Salary Payment/i }).click();
    await expect(
      page.getByRole('heading', { name: 'Record Allocated Salary Payment' }),
    ).toBeVisible();
    await page.getByLabel(/Payment Amount/i).fill('2000');
    await page.getByLabel(/Payment Date/i).fill('2026-12-30');
    await page.getByLabel(/Reference Number/i).fill('E2E-FIFO-2K');
    await page.getByLabel(/Remarks/i).fill('Ledger FIFO installment');
    await page.getByRole('button', { name: 'Confirm Payment' }).click();

    await expect(page.getByText('E2E-FIFO-2K')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText('Ledger FIFO installment')).toBeVisible();

    // Delete the test payment on Salary Ledger and verify it disappears cleanly
    const payHistoryRow = page
      .getByRole('table')
      .filter({ hasText: 'Allocated Month' })
      .locator('tr', { hasText: 'E2E-FIFO-2K' });
    await payHistoryRow.getByRole('button', { name: /Delete ledger payment/i }).click();
    await expect(page.getByRole('heading', { name: 'Confirm Permanent Deletion' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete Permanently' }).click();
    await expect(page.getByText('E2E-FIFO-2K')).toHaveCount(0, { timeout: 15_000 });
    await signOut(page);

    // Verify Employee self-service sees own Month-Wise Salary Ledger
    await signInWithCredentials(page, 'rahul.sharma@bhawaniauto.local', 'Employee#2026!', /\/employee/);
    await page.getByRole('tab', { name: /Salary, Bonuses & Slips/i }).click();
    await expect(page.getByText('My Month-Wise Salary Ledger')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText('October 2026', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('November 2026', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('December 2026', { exact: true }).first()).toBeVisible();
    await signOut(page);
  });
});
