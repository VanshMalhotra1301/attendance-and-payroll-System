import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { requireEmployeeAccess, requirePermission } from '@/server/auth/guards';

describe('Phase 6 & 9 Integration: Payroll Generation, Snapshots, Advance Recovery, Payments & PDF', () => {
  it('runs complete payroll lifecycle under Accounts Manager & Owner, blocks HR/Employee mutations, and keeps snapshots immutable', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const accLogin = await container.services.auth.login(
      { email: 'accounts@bhawaniauto.local', password: 'Accounts#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p6_acc' },
    );
    const hrLogin = await container.services.auth.login(
      { email: 'hr@bhawaniauto.local', password: 'HrManager#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p6_hr' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p6_emp' },
    );

    const { ctx: accCtx } = await requirePermission('payroll:manage', {
      rawToken: accLogin.signedToken,
      container,
    });
    const { ctx: hrCtx } = await requirePermission('employee:manage', {
      rawToken: hrLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    // Accounts Manager creates custom policy
    const customPolicy = await container.services.payroll.createPolicy(accCtx, {
      name: 'Workshop 30-Day Policy',
      payCycleAnchorDay: 1,
      paydayOffsetDays: 5,
      prorationBasis: 'FIXED_30_DAYS',
      roundingMode: 'HALF_UP',
      overtimeMultiplierBps: 20000,
      lateGracePenaltyEnabled: false,
      lateCountPerHalfDay: 3,
      autoDeductApprovedAdvances: true,
      customDivisorDays: null,
      unmarkedDaysAsPresent: true,
      dailyWorkHours: 8,
      isDefault: false,
      effectiveFrom: '2026-12-01',
    });
    expect(customPolicy.prorationBasis).toBe('FIXED_30_DAYS');

    // HR activates invited employee Priya before Dec payroll
    const priyaProfile = await container.services.employee.getEmployeeById(
      hrCtx,
      DEMO_IDS.bhawani.empPriya,
    );
    await container.services.employee.toggleEmployeeStatus(hrCtx, DEMO_IDS.bhawani.empPriya, {
      status: 'ACTIVE',
      reason: 'Onboarding completed before payroll run',
      expectedVersion: priyaProfile.version,
    });

    // Accounts Manager requests & disburses advance for Priya
    const priyaAdv = await container.services.payroll.createAdvance(accCtx, {
      employeeId: DEMO_IDS.bhawani.empPriya,
      principalAmountMinor: 1000000,
      installmentAmountMinor: 250000,
      reason: 'Relocation setup advance',
    });
    const disbursedPriyaAdv = await container.services.payroll.decideAdvance(accCtx, priyaAdv.id, {
      decision: 'DISBURSED',
      disbursementRef: 'NEFT-ADV-22',
      expectedVersion: priyaAdv.version,
    });
    expect(disbursedPriyaAdv.status).toBe('DISBURSED');

    // Employee and HR Manager blocked from generating payroll runs
    await expect(
      container.services.payroll.createAndCalculateRun(rahulCtx, {
        year: 2026,
        month: 12,
        autoCalculate: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.createAndCalculateRun(hrCtx, {
        year: 2026,
        month: 12,
        autoCalculate: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const preview = await container.services.payroll.createAndCalculateRun(accCtx, {
      year: 2026,
      month: 12,
      policyId: customPolicy.id,
      autoCalculate: true,
    });
    expect(preview.run.status).toBe('CALCULATED');
    expect(preview.run.paymentStatus).toBe('PENDING');
    expect(preview.entries.length).toBeGreaterThanOrEqual(3);

    await expect(
      container.services.payroll.createAndCalculateRun(accCtx, {
        year: 2026,
        month: 12,
        autoCalculate: true,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const rahulEntryBefore = preview.entries.find((e) => e.employeeId === DEMO_IDS.bhawani.empRahul)!;
    expect(rahulEntryBefore.advanceDeductedMinor).toBe(200000);
    expect(rahulEntryBefore.netPayMinor).toBe(
      rahulEntryBefore.grossEarningsMinor - rahulEntryBefore.totalDeductionsMinor,
    );

    const withBonus = await container.services.payroll.addEntryAdjustment(accCtx, rahulEntryBefore.id, {
      code: 'BONUS',
      name: 'Year-End Performance Bonus',
      category: 'EARNING',
      amountMinor: 500000,
      notes: 'Exceeded dispatch SLAs',
    });
    const withManualDed = await container.services.payroll.addEntryAdjustment(
      accCtx,
      rahulEntryBefore.id,
      {
        code: 'KIT_FEE',
        name: 'Safety Kit Replacement',
        category: 'DEDUCTION',
        amountMinor: 50000,
        notes: 'Manual deduction',
      },
    );
    const rahulAdjusted = withManualDed.entries.find((e) => e.id === rahulEntryBefore.id)!;
    expect(rahulAdjusted.grossEarningsMinor).toBe(rahulEntryBefore.grossEarningsMinor + 500000);
    expect(rahulAdjusted.totalDeductionsMinor).toBe(rahulEntryBefore.totalDeductionsMinor + 50000);
    expect(rahulAdjusted.netPayMinor).toBe(
      rahulAdjusted.grossEarningsMinor - rahulAdjusted.totalDeductionsMinor,
    );

    const approved = await container.services.payroll.transitionRun(
      accCtx,
      withBonus.run.id,
      'APPROVED',
      { expectedVersion: withManualDed.run.version },
    );
    const finalized = await container.services.payroll.transitionRun(
      accCtx,
      approved.run.id,
      'FINALIZED',
      { expectedVersion: approved.run.version, acknowledgeWarnings: true },
    );
    expect(finalized.run.status).toBe('FINALIZED');
    expect(finalized.run.paymentStatus).toBe('PENDING');

    await expect(
      container.services.payroll.addEntryAdjustment(accCtx, rahulEntryBefore.id, {
        code: 'LATE_BONUS',
        name: 'Blocked edit',
        category: 'EARNING',
        amountMinor: 10000,
      }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE_VIOLATION' });

    const advancesAfter = await container.services.payroll.listAdvances(accCtx, {
      page: 1,
      pageSize: 20,
    });
    const priyaAdvAfter = advancesAfter.items.find((a) => a.id === priyaAdv.id)!;
    expect(priyaAdvAfter.remainingBalanceMinor).toBe(750000);
    expect(priyaAdvAfter.status).toBe('REPAYING');

    // Historical immutability: revise salary after finalization -> Dec payslip retains finalized numbers
    await container.services.employee.reviseSalaryPackage(accCtx, DEMO_IDS.bhawani.empRahul, {
      monthlyCtcMinor: 8500000,
      effectiveFrom: '2026-12-01',
      reason: 'Retroactive executive package promotion',
      items: [],
    });

    const rahulSlips = await container.services.payroll.listPayslips(rahulCtx, {
      page: 1,
      pageSize: 10,
    });
    const decSlip = rahulSlips.items.find((s) => s.year === 2026 && s.month === 12)!;
    expect(decSlip.grossEarningsMinor).toBe(rahulAdjusted.grossEarningsMinor);
    expect(decSlip.totalDeductionsMinor).toBe(rahulAdjusted.totalDeductionsMinor);
    expect(decSlip.netPayMinor).toBe(rahulAdjusted.netPayMinor);
    expect(decSlip.paymentStatus).toBe('PENDING');

    const firstPartial = Math.floor(rahulAdjusted.netPayMinor / 2);
    const pmt1 = await container.services.payroll.recordSalaryPayment(accCtx, {
      payrollEntryId: rahulAdjusted.id,
      amountMinor: firstPartial,
      paymentMethod: 'NEFT_RTGS',
      referenceNumber: 'UTR-PARTIAL-001',
      idempotencyKey: 'pmt-key-1',
    });
    const pmt1Retry = await container.services.payroll.recordSalaryPayment(accCtx, {
      payrollEntryId: rahulAdjusted.id,
      amountMinor: firstPartial,
      paymentMethod: 'NEFT_RTGS',
      referenceNumber: 'UTR-PARTIAL-001',
      idempotencyKey: 'pmt-key-1',
    });
    expect(pmt1Retry.id).toBe(pmt1.id);

    await expect(
      container.services.payroll.recordSalaryPayment(accCtx, {
        payrollEntryId: rahulAdjusted.id,
        amountMinor: rahulAdjusted.netPayMinor,
        paymentMethod: 'NEFT_RTGS',
        referenceNumber: 'UTR-OVERPAY',
      }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE_VIOLATION' });

    const afterPartial = await container.services.payroll.getRunDetail(accCtx, finalized.run.id);
    const partialEntry = afterPartial.entries.find((e) => e.id === rahulAdjusted.id)!;
    expect(partialEntry.paymentStatus).toBe('PARTIAL');
    expect(afterPartial.run.paymentStatus).toBe('PARTIAL');

    for (const e of afterPartial.entries) {
      if (e.remainingAmountMinor > 0) {
        await container.services.payroll.recordSalaryPayment(accCtx, {
          payrollEntryId: e.id,
          paymentMethod: 'BANK_TRANSFER',
          referenceNumber: `UTR-SETTLE-${e.employeeCode ?? e.id.slice(0, 4)}`,
        });
      }
    }

    const afterFull = await container.services.payroll.getRunDetail(accCtx, finalized.run.id);
    expect(afterFull.run.paymentStatus).toBe('PAID');
    expect(afterFull.run.status).toBe('PAID');
    expect(afterFull.run.remainingAmountMinor).toBe(0);

    const pdf = await container.services.payroll.generatePayslipPdf(rahulCtx, decSlip.id);
    expect(pdf.filename).toBe(`${decSlip.payslipNumber}.pdf`);
    expect(new TextDecoder().decode(pdf.bytes).startsWith('%PDF-1.4')).toBe(true);

    const rahulPayments = await container.services.payroll.listSalaryPayments(rahulCtx);
    expect(rahulPayments.every((p) => p.employeeId === DEMO_IDS.bhawani.empRahul)).toBe(true);
    expect(rahulPayments.some((p) => p.referenceNumber === 'UTR-PARTIAL-001')).toBe(true);
  });
});
