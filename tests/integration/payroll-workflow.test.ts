import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { requireEmployeeAccess, requirePermission } from '@/server/auth/guards';

describe('Phase 6 & 9 Integration: Payroll Generation, Snapshots, Advance Recovery, Payments & PDF', () => {
  it('runs complete payroll lifecycle under Admin & Owner, blocks Employee mutations, and keeps snapshots immutable', async () => {
    const container = createAppContainer(createSeededInMemoryStore());

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p6_admin' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'p6_emp' },
    );

    const { ctx: accCtx } = await requirePermission('payroll:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    const { ctx: empManageCtx } = await requirePermission('employee:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    // Admin creates Fixed 30-Day policy
    const customPolicy = await container.services.payroll.createPolicy(accCtx, {
      name: 'Workshop Fixed 30-Day Policy',
      payCycleAnchorDay: 1,
      paydayOffsetDays: 5,
      prorationBasis: 'FIXED_30_DAYS',
      roundingMode: 'HALF_UP',
      countHolidaysAsPayable: false,
      countPaidLeaveAsPayable: true,
      countWeeklyOffsAsPayable: false,
      autoDeductApprovedAdvances: true,
      unmarkedDaysAsPresent: true,
      isDefault: false,
      effectiveFrom: '2026-12-01',
    });
    expect(customPolicy.prorationBasis).toBe('FIXED_30_DAYS');

    // Admin activates invited employee Priya before Dec payroll
    const priyaProfile = await container.services.employee.getEmployeeById(
      empManageCtx,
      DEMO_IDS.bhawani.empPriya,
    );
    await container.services.employee.toggleEmployeeStatus(empManageCtx, DEMO_IDS.bhawani.empPriya, {
      status: 'ACTIVE',
      reason: 'Onboarding completed before payroll run',
      expectedVersion: priyaProfile.version,
    });

    // Admin issues advance directly for Priya with mandatory Advance Date (no installment workflow)
    const priyaAdv = await container.services.payroll.createAdvance(accCtx, {
      employeeId: DEMO_IDS.bhawani.empPriya,
      amountMinor: 1000000,
      advanceDate: '2026-12-08',
      paymentMethod: 'BANK_TRANSFER',
      referenceNumber: 'NEFT-ADV-22',
      remarks: 'Relocation setup advance',
    });
    expect(priyaAdv.status).toBe('ISSUED');
    expect(priyaAdv.advanceDate).toBe('2026-12-08');
    expect(priyaAdv.applicablePeriod).toBe('2026-12');
    expect(priyaAdv.paymentMethod).toBe('BANK_TRANSFER');

    // Oversized advance for Priya's other advance scenario (exceeds salary -> partial recovery & carry-forward)
    const oversizedEmpAdv = await container.services.payroll.createAdvance(accCtx, {
      employeeId: DEMO_IDS.bhawani.empPriya,
      amountMinor: 6000000, // Combined ₹70,000 advances exceed Priya's monthly net pay!
      advanceDate: '2026-12-09',
      paymentMethod: 'UPI',
      referenceNumber: 'UPI-PRIYA-09',
    });
    expect(oversizedEmpAdv.status).toBe('ISSUED');

    // Employee blocked from generating payroll runs
    await expect(
      container.services.payroll.createAndCalculateRun(rahulCtx, {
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
    // Full ₹5,000 Dec advance (no ₹2 or partial installment!)
    expect(rahulEntryBefore.advanceDeductedMinor).toBe(500000);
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
    // Rahul's ₹5,000 advance is completely DEDUCTED; Priya's Dec 8 advance DEDUCTED and Dec 9 advance PARTIALLY_RECOVERED -> 2027-01
    const rahulDecAdvAfter = advancesAfter.items.find((a) => a.advanceDate === '2026-12-10')!;
    expect(rahulDecAdvAfter.remainingBalanceMinor).toBe(0);
    expect(rahulDecAdvAfter.status).toBe('DEDUCTED');

    const priyaAdvAfter = advancesAfter.items.find((a) => a.id === priyaAdv.id)!;
    expect(priyaAdvAfter.remainingBalanceMinor).toBe(0);
    expect(priyaAdvAfter.status).toBe('DEDUCTED');

    const priyaOversizedAfter = advancesAfter.items.find((a) => a.id === oversizedEmpAdv.id)!;
    expect(priyaOversizedAfter.status).toBe('PARTIALLY_RECOVERED');
    expect(priyaOversizedAfter.remainingBalanceMinor).toBeGreaterThan(0);
    expect(priyaOversizedAfter.applicablePeriod).toBe('2027-01');
    const priyaDecEntry = finalized.entries.find((e) => e.employeeId === DEMO_IDS.bhawani.empPriya)!;
    expect(priyaDecEntry.netPayMinor).toBe(0);

    // Issuing a new advance dated inside already-finalized Dec 2026 allocates automatically to next unfinalized period 2027-01
    const postFinalAdv = await container.services.payroll.createAdvance(accCtx, {
      employeeId: DEMO_IDS.bhawani.empRahul,
      amountMinor: 300000,
      advanceDate: '2026-12-28',
      paymentMethod: 'CASH',
    });
    expect(postFinalAdv.advanceDate).toBe('2026-12-28');
    expect(postFinalAdv.applicablePeriod).toBe('2027-01');
    expect(postFinalAdv.status).toBe('OUTSTANDING');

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

    // 3 separate partial payments against immutable finalized December salary (₹5,000 + ₹3,000 + remaining = PAID)
    const part1Minor = 500000;
    const part2Minor = 300000;
    const part3Minor = rahulAdjusted.netPayMinor - part1Minor - part2Minor;

    const pmt1 = await container.services.payroll.recordSalaryPayment(accCtx, {
      payrollEntryId: rahulAdjusted.id,
      amountMinor: part1Minor,
      paymentDate: '2026-12-28',
      paymentMethod: 'CASH',
      remarks: '1st partial cash payout',
      idempotencyKey: 'pmt-key-1',
    });
    expect(pmt1.paymentDate).toBe('2026-12-28');
    expect(pmt1.period).toBe('2026-12');
    expect(pmt1.remarks).toBe('1st partial cash payout');

    // Duplicate idempotency retry returns exact payment without double-counting
    const pmt1Retry = await container.services.payroll.recordSalaryPayment(accCtx, {
      payrollEntryId: rahulAdjusted.id,
      amountMinor: part1Minor,
      paymentDate: '2026-12-28',
      paymentMethod: 'CASH',
      remarks: '1st partial cash payout',
      idempotencyKey: 'pmt-key-1',
    });
    expect(pmt1Retry.id).toBe(pmt1.id);

    const pmt2 = await container.services.payroll.recordSalaryPayment(accCtx, {
      payrollEntryId: rahulAdjusted.id,
      amountMinor: part2Minor,
      paymentDate: '2026-12-29',
      paymentMethod: 'UPI',
      referenceNumber: 'UPI-PARTIAL-002',
    });
    expect(pmt2.paymentMethod).toBe('UPI');

    // Overpayment beyond remaining balance rejected cleanly
    await expect(
      container.services.payroll.recordSalaryPayment(accCtx, {
        payrollEntryId: rahulAdjusted.id,
        amountMinor: rahulAdjusted.netPayMinor,
        paymentDate: '2026-12-30',
        paymentMethod: 'NEFT_RTGS',
        referenceNumber: 'UTR-OVERPAY',
      }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE_VIOLATION' });

    const afterPartial = await container.services.payroll.getRunDetail(accCtx, finalized.run.id);
    const partialEntry = afterPartial.entries.find((e) => e.id === rahulAdjusted.id)!;
    expect(partialEntry.paidAmountMinor).toBe(part1Minor + part2Minor);
    expect(partialEntry.remainingAmountMinor).toBe(part3Minor);
    expect(partialEntry.paymentStatus).toBe('PARTIAL');
    expect(afterPartial.run.paymentStatus).toBe('PARTIAL');

    // Final 3rd payment settles Rahul in full -> PAID
    await container.services.payroll.recordSalaryPayment(accCtx, {
      payrollEntryId: rahulAdjusted.id,
      amountMinor: part3Minor,
      paymentDate: '2026-12-31',
      paymentMethod: 'BANK_TRANSFER',
      referenceNumber: 'UTR-FINAL-003',
      remarks: 'Final settlement',
    });

    // Additional payment on already-PAID entry rejected
    await expect(
      container.services.payroll.recordSalaryPayment(accCtx, {
        payrollEntryId: rahulAdjusted.id,
        amountMinor: 10000,
        paymentDate: '2026-12-31',
        paymentMethod: 'CASH',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // Settle remaining entries in run
    for (const e of afterPartial.entries) {
      if (e.id !== rahulAdjusted.id && e.remainingAmountMinor > 0) {
        await container.services.payroll.recordSalaryPayment(accCtx, {
          payrollEntryId: e.id,
          amountMinor: e.remainingAmountMinor,
          paymentDate: '2026-12-31',
          paymentMethod: 'BANK_TRANSFER',
          referenceNumber: `UTR-SETTLE-${e.employeeCode ?? e.id.slice(0, 4)}`,
        });
      }
    }

    const afterFull = await container.services.payroll.getRunDetail(accCtx, finalized.run.id);
    expect(afterFull.run.paymentStatus).toBe('PAID');
    expect(afterFull.run.status).toBe('PAID');
    expect(afterFull.run.remainingAmountMinor).toBe(0);

    // Employee-wise + month-wise ledger filtering
    const decRahulLedger = await container.services.payroll.listSalaryPayments(accCtx, {
      employeeId: DEMO_IDS.bhawani.empRahul,
      year: 2026,
      month: 12,
    });
    expect(decRahulLedger).toHaveLength(3);
    expect(decRahulLedger.reduce((s, p) => s + p.amountMinor, 0)).toBe(rahulAdjusted.netPayMinor);

    const pdf = await container.services.payroll.generatePayslipPdf(rahulCtx, decSlip.id);
    expect(pdf.filename).toBe(`${decSlip.payslipNumber}.pdf`);
    expect(new TextDecoder().decode(pdf.bytes).startsWith('%PDF-1.4')).toBe(true);

    const rahulPayments = await container.services.payroll.listSalaryPayments(rahulCtx);
    expect(rahulPayments.every((p) => p.employeeId === DEMO_IDS.bhawani.empRahul)).toBe(true);
    expect(rahulPayments.some((p) => p.referenceNumber === 'UPI-PARTIAL-002')).toBe(true);
    expect(rahulPayments.some((p) => p.remarks === '1st partial cash payout')).toBe(true);
  });
});
