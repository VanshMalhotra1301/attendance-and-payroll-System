import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@infra/container';
import { createSeededInMemoryStore, DEMO_IDS } from '@infra/persistence/memory/seed';
import { asLocalDate } from '@shared/kernel';
import { requireEmployeeAccess, requirePermission } from '@/server/auth/guards';

describe('Month-Wise Salary Ledger & Accumulated Pending Salary Integration', () => {
  it('calculates unprocessed pending months independently using historical salary revisions, accumulates balances, allocates FIFO & manual payments, enforces RBAC, and exports SALARY_LEDGER', async () => {
    const fixedNow = new Date('2026-12-20T10:00:00.000Z');
    const clock = { now: () => fixedNow, nowIso: () => fixedNow.toISOString() };
    const store = createSeededInMemoryStore();
    const container = createAppContainer(store, clock);

    const adminLogin = await container.services.auth.login(
      { email: 'admin@bhawaniauto.local', password: 'Admin#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'sl_admin' },
    );
    const rahulLogin = await container.services.auth.login(
      { email: 'rahul.sharma@bhawaniauto.local', password: 'Employee#2026!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest', requestId: 'sl_rahul' },
    );

    const { ctx: adminCtx } = await requirePermission('payroll:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    const { ctx: empCtx } = await requirePermission('employee:manage', {
      rawToken: adminLogin.signedToken,
      container,
    });
    const { ctx: rahulCtx } = await requireEmployeeAccess({
      rawToken: rahulLogin.signedToken,
      container,
    });

    // 1) Create a fixed 30-day policy with unmarkedDaysAsPresent = false so attendance drives payable days accurately
    const strictPolicy = await container.services.payroll.createPolicy(adminCtx, {
      name: 'Workshop Strict Fixed-30 Ledger Policy',
      payCycleAnchorDay: 1,
      paydayOffsetDays: 5,
      prorationBasis: 'FIXED_30_DAYS',
      roundingMode: 'HALF_UP',
      countHolidaysAsPayable: false,
      countPaidLeaveAsPayable: true,
      countWeeklyOffsAsPayable: false,
      autoDeductApprovedAdvances: true,
      unmarkedDaysAsPresent: false,
      isDefault: true,
      effectiveFrom: '2026-01-01',
    });

    // 2) Create a new employee hired on 2026-09-15; assign salary starting ONLY 2026-10-01 (₹15,000) and revise in Dec (₹18,000)
    const created = await container.services.employee.createEmployee(empCtx, {
      employeeCode: 'BAP-099',
      firstName: 'Karan',
      lastName: 'Mehta',
      workEmail: 'karan.mehta@bhawaniauto.local',
      phone: '+91-9811199099',
      branchId: DEMO_IDS.bhawani.branchHq,
      departmentId: DEMO_IDS.bhawani.deptOps,
      designationId: DEMO_IDS.bhawani.desigTech,
      employmentType: 'FULL_TIME',
      joiningDate: '2026-09-15',
      userRole: 'EMPLOYEE',
      sendInvite: false,
    });
    const empId = created.employee.id;
    const compBasicId = '60000000-0000-4000-8000-000000000101';

    await container.services.employee.reviseSalaryPackage(empCtx, empId, {
      effectiveFrom: '2026-10-01',
      monthlyCtcMinor: 1500000, // ₹15,000 -> ₹500/day
      reason: 'Initial Oct-Nov fixed pay',
      items: [{ componentId: compBasicId, calcType: 'FIXED', amountMinor: 1500000 }],
    });
    await container.services.employee.reviseSalaryPackage(empCtx, empId, {
      effectiveFrom: '2026-12-01',
      monthlyCtcMinor: 1800000, // ₹18,000 -> ₹600/day starting Dec only!
      reason: 'December appraisal increment',
      items: [{ componentId: compBasicId, calcType: 'FIXED', amountMinor: 1800000 }],
    });

    // Mark attendance:
    // Sept 2026: NO attendance & NO salary package -> clearly flagged
    // Oct 2026: 30 days PRESENT -> ₹15,000
    // Nov 2026: 28 days PRESENT -> 28 * ₹500 = ₹14,000
    // Dec 2026: 25 days PRESENT -> 25 * ₹600 = ₹15,000
    const attInputs: Array<{ date: string; status: 'PRESENT' }> = [];
    for (let d = 1; d <= 30; d++) {
      attInputs.push({ date: `2026-10-${String(d).padStart(2, '0')}`, status: 'PRESENT' });
    }
    for (let d = 1; d <= 28; d++) {
      attInputs.push({ date: `2026-11-${String(d).padStart(2, '0')}`, status: 'PRESENT' });
    }
    for (let d = 1; d <= 25; d++) {
      attInputs.push({ date: `2026-12-${String(d).padStart(2, '0')}`, status: 'PRESENT' });
    }
    for (const row of attInputs) {
      await container.services.attendance.recordManualAttendance(adminCtx, {
        employeeId: empId,
        attendanceDate: asLocalDate(row.date),
        status: row.status,
      });
    }

    // 3) Inspect unprocessed months before processing
    const initialLedger = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    const sepUnprocessed = initialLedger.unprocessedMonths.find((u) => u.period === '2026-09')!;
    const octUnprocessed = initialLedger.unprocessedMonths.find((u) => u.period === '2026-10')!;
    const novUnprocessed = initialLedger.unprocessedMonths.find((u) => u.period === '2026-11')!;
    const decUnprocessed = initialLedger.unprocessedMonths.find((u) => u.period === '2026-12')!;

    expect(sepUnprocessed.readiness).toBe('MISSING_SALARY_AND_ATTENDANCE');
    expect(sepUnprocessed.hasSalaryPackage).toBe(false);
    expect(sepUnprocessed.hasMissingAttendance).toBe(true);

    expect(octUnprocessed.readiness).toBe('READY');
    expect(octUnprocessed.effectiveMonthlySalaryMinor).toBe(1500000);
    expect(novUnprocessed.effectiveMonthlySalaryMinor).toBe(1500000);
    expect(decUnprocessed.effectiveMonthlySalaryMinor).toBe(1800000);

    // Attempt to auto-finalize Sept without salary package or acknowledgement -> blocked cleanly
    await expect(
      container.services.payroll.processPendingMonthsForEmployee(adminCtx, {
        employeeId: empId,
        periods: [{ year: 2026, month: 9 }],
        policyId: strictPolicy.id,
        autoFinalize: true,
        acknowledgeWarnings: false,
      }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE_VIOLATION' });

    // 4) Process Oct individually first (not auto-finalized yet), then bulk finalize Oct + Nov + Dec
    const octDraftRes = await container.services.payroll.processPendingMonthsForEmployee(adminCtx, {
      employeeId: empId,
      periods: [{ year: 2026, month: 10 }],
      policyId: strictPolicy.id,
      autoFinalize: false,
      acknowledgeWarnings: false,
    });
    expect(octDraftRes.processedMonths).toHaveLength(1);
    expect(octDraftRes.processedMonths[0]!.isFinalized).toBe(false);
    expect(octDraftRes.processedMonths[0]!.netPayMinor).toBe(1500000);

    // Unfinalized Oct is excluded from finalized Total Payable until finalized
    const afterDraftLedger = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    expect(afterDraftLedger.summary.draftMonthsCount).toBe(1);
    expect(afterDraftLedger.summary.totalPayableMinor).toBe(0);

    // Bulk process Oct, Nov, Dec (all get separate runs & finalized entries!)
    const bulkRes = await container.services.payroll.processPendingMonthsForEmployee(adminCtx, {
      employeeId: empId,
      periods: [
        { year: 2026, month: 12 }, // Intentionally out of order to verify chronological sorting
        { year: 2026, month: 10 },
        { year: 2026, month: 11 },
      ],
      policyId: strictPolicy.id,
      autoFinalize: true,
      acknowledgeWarnings: false,
    });
    expect(bulkRes.processedMonths).toHaveLength(3);
    expect(bulkRes.processedMonths.map((p) => p.period)).toEqual(['2026-10', '2026-11', '2026-12']);

    // Re-processing an already finalized month skips immutably without modifying or duplicating
    const reprocessRes = await container.services.payroll.processPendingMonthsForEmployee(adminCtx, {
      employeeId: empId,
      periods: [{ year: 2026, month: 10 }],
      policyId: strictPolicy.id,
      autoFinalize: true,
      acknowledgeWarnings: false,
    });
    expect(reprocessRes.processedMonths).toHaveLength(0);
    expect(reprocessRes.skippedMonths).toHaveLength(1);

    // 5) Verify ₹44,000 accumulated payable across 3 distinct monthly entries
    const finalizedLedger = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    expect(finalizedLedger.months).toHaveLength(3);
    expect(finalizedLedger.months.map((m) => m.netPayMinor)).toEqual([1500000, 1400000, 1500000]);
    expect(finalizedLedger.summary.totalPayableMinor).toBe(4400000); // ₹44,000
    expect(finalizedLedger.summary.totalPaidMinor).toBe(0);
    expect(finalizedLedger.summary.totalOutstandingMinor).toBe(4400000);

    // Verify processing Karan's Dec did NOT disturb another employee's ability to calculate/finalize Dec independently
    const rahulDecRes = await container.services.payroll.processPendingMonthsForEmployee(adminCtx, {
      employeeId: DEMO_IDS.bhawani.empRahul,
      periods: [{ year: 2026, month: 12 }],
      policyId: strictPolicy.id,
      autoFinalize: true,
      acknowledgeWarnings: false,
    });
    expect(rahulDecRes.processedMonths).toHaveLength(1);

    // Verify an issue of an advance dated Dec 19 stays separate from unpaid salary and does not alter finalized Dec
    const karanAdv = await container.services.payroll.createAdvance(adminCtx, {
      employeeId: empId,
      amountMinor: 300000, // ₹3,000
      advanceDate: '2026-12-19',
      paymentMethod: 'CASH',
      remarks: 'Separate advance check',
    });
    expect(karanAdv.applicablePeriod).toBe('2027-01'); // Dec is finalized for Karan, so rolls to next unfinalized month
    expect(karanAdv.status).toBe('OUTSTANDING');

    // 6) Record ₹10,000 payment using OLDEST_FIRST (FIFO) -> remaining ₹34,000 (Oct ₹5k left, Nov ₹14k left, Dec ₹15k left)
    const pay10k = await container.services.payroll.recordAllocatedSalaryPayment(adminCtx, {
      employeeId: empId,
      amountMinor: 1000000,
      paymentDate: '2026-12-20',
      paymentMethod: 'BANK_TRANSFER',
      allocationMode: 'OLDEST_FIRST',
      referenceNumber: 'UTR-FIFO-10K',
      remarks: 'Partial pending salary settlement',
      idempotencyKey: 'fifo-idem-10k',
    });
    expect(pay10k.totalAmountMinor).toBe(1000000);
    expect(pay10k.allocatedMonthsLabel).toBe('2026-10');
    expect(pay10k.allocations[0]!.remainingAfterMinor).toBe(500000);

    // Idempotent retry must return exact existing batch without double counting
    const pay10kRetry = await container.services.payroll.recordAllocatedSalaryPayment(adminCtx, {
      employeeId: empId,
      amountMinor: 1000000,
      paymentDate: '2026-12-20',
      paymentMethod: 'BANK_TRANSFER',
      allocationMode: 'OLDEST_FIRST',
      idempotencyKey: 'fifo-idem-10k',
    });
    expect(pay10kRetry.paymentBatchId).toBe(pay10k.paymentBatchId);

    const after10kLedger = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    expect(after10kLedger.summary.totalPayableMinor).toBe(4400000);
    expect(after10kLedger.summary.totalPaidMinor).toBe(1000000);
    expect(after10kLedger.summary.totalOutstandingMinor).toBe(3400000);
    expect(after10kLedger.summary.pendingAdvanceBalanceMinor).toBe(300000); // Advance stays intact & separate!

    // Record cross-month ₹12,000 FIFO -> finishes Oct (₹5,000) + applies ₹7,000 to Nov (₹7,000 left)
    const pay12k = await container.services.payroll.recordAllocatedSalaryPayment(adminCtx, {
      employeeId: empId,
      amountMinor: 1200000,
      paymentDate: '2026-12-21',
      paymentMethod: 'UPI',
      allocationMode: 'OLDEST_FIRST',
      referenceNumber: 'UPI-FIFO-12K',
    });
    expect(pay12k.allocatedMonthsLabel).toBe('2026-10, 2026-11');
    expect(pay12k.allocations.map((a) => [a.period, a.amountMinor])).toEqual([
      ['2026-10', 500000],
      ['2026-11', 700000],
    ]);

    const after22kLedger = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    const [octRow, novRow, decRow] = after22kLedger.months;
    expect(octRow!.paymentStatus).toBe('PAID');
    expect(novRow!.paymentStatus).toBe('PARTIAL');
    expect(novRow!.remainingAmountMinor).toBe(700000);
    expect(decRow!.paymentStatus).toBe('PENDING');
    expect(decRow!.remainingAmountMinor).toBe(1500000);
    expect(after22kLedger.summary.totalOutstandingMinor).toBe(2200000);

    // 7) Record MANUAL allocation specifically targeting Dec (₹5,000)
    const payManualDec = await container.services.payroll.recordAllocatedSalaryPayment(adminCtx, {
      employeeId: empId,
      amountMinor: 500000,
      paymentDate: '2026-12-22',
      paymentMethod: 'CASH',
      allocationMode: 'MANUAL',
      allocations: [{ payrollEntryId: decRow!.payrollEntryId, amountMinor: 500000 }],
      remarks: 'Cash part-payment for Dec',
    });
    expect(payManualDec.allocationMode).toBe('MANUAL');
    expect(payManualDec.allocatedMonthsLabel).toBe('2026-12');

    // Reject overpayment cleanly
    await expect(
      container.services.payroll.recordAllocatedSalaryPayment(adminCtx, {
        employeeId: empId,
        amountMinor: 2500000, // exceeds remaining ₹17,000
        paymentDate: '2026-12-23',
        paymentMethod: 'CASH',
        allocationMode: 'OLDEST_FIRST',
      }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE_VIOLATION' });

    // 8) Overview, Admin Analytics & SALARY_LEDGER CSV/XLSX/PDF export
    const overview = await container.services.payroll.getSalaryLedgerOverview(adminCtx, {
      status: 'OVERDUE',
    });
    const karanOverview = overview.employees.find((e) => e.employeeId === empId)!;
    expect(karanOverview.totalOutstandingMinor).toBe(1700000);
    expect(karanOverview.isOverdue).toBe(true);
    expect(karanOverview.oldestUnpaidPeriod).toBe('2026-11');

    const analytics = await container.services.reporting.getAdminAnalytics(adminCtx, {
      year: 2026,
      month: 12,
      asOfDate: '2026-12-20',
    });
    expect(analytics.kpis.accumulatedOutstandingSalaryMinor).toBeGreaterThanOrEqual(1700000);
    expect(analytics.kpis.overdueSalaryEmployeesCount).toBeGreaterThanOrEqual(1);
    expect(analytics.employeeOutstandingSummary.some((r) => r.employeeId === empId)).toBe(true);

    const ledgerReport = await container.services.reporting.runReport(adminCtx, 'SALARY_LEDGER', {
      employeeId: empId,
      page: 1,
      pageSize: 20,
    });
    expect(ledgerReport.rows).toHaveLength(3);
    const csvExport = await container.services.reporting.exportReport(adminCtx, 'SALARY_LEDGER', 'csv', {
      employeeId: empId,
      page: 1,
      pageSize: 20,
    });
    expect(new TextDecoder().decode(csvExport.bytes)).toContain('Karan Mehta');

    const pdfExport = await container.services.reporting.exportReport(adminCtx, 'SALARY_LEDGER', 'pdf', {
      employeeId: empId,
      page: 1,
      pageSize: 20,
    });
    expect(new TextDecoder().decode(pdfExport.bytes).startsWith('%PDF-1.4')).toBe(true);

    // 9) RBAC Enforcement: Employee cannot access Admin overview, cannot view Karan's ledger, can view own ledger
    await expect(container.services.payroll.getSalaryLedgerOverview(rahulCtx)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      container.services.payroll.getEmployeeSalaryLedger(rahulCtx, empId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const rahulOwnLedger = await container.services.payroll.getEmployeeSalaryLedger(
      rahulCtx,
      DEMO_IDS.bhawani.empRahul,
    );
    expect(rahulOwnLedger.employee.id).toBe(DEMO_IDS.bhawani.empRahul);
    expect(rahulOwnLedger.months.length).toBeGreaterThanOrEqual(3);

    // 10) Delete workflows: Employee blocked; Admin deletes accidental advances, payments, entries/payslips & runs cleanly
    await expect(
      container.services.payroll.deleteAdvance(rahulCtx, karanAdv.id),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.deleteSalaryPayment(rahulCtx, payManualDec.payments[0]!.id),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      container.services.payroll.deletePayrollEntry(rahulCtx, decRow!.payrollEntryId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Deleting an unrecovered advance succeeds
    await container.services.payroll.deleteAdvance(adminCtx, karanAdv.id);
    const afterAdvDelete = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    expect(afterAdvDelete.summary.pendingAdvanceBalanceMinor).toBe(0);

    // Deleting an advance already deducted in finalized payroll is blocked until that entry is removed
    const seededNovAdv = await container.services.payroll.listAdvances(adminCtx, { page: 1, pageSize: 50 }, DEMO_IDS.bhawani.empRahul);
    const deductedAdv = seededNovAdv.items.find((a) => a.status === 'DEDUCTED')!;
    await expect(
      container.services.payroll.deleteAdvance(adminCtx, deductedAdv.id),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE_VIOLATION' });

    // Deleting manual payment restores Dec remaining balance from ₹10k back to ₹15k
    await container.services.payroll.deleteSalaryPayment(adminCtx, payManualDec.payments[0]!.id);
    const afterPayDelete = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    const decAfterPayDelete = afterPayDelete.months.find((m) => m.period === '2026-12')!;
    expect(decAfterPayDelete.paidAmountMinor).toBe(0);
    expect(decAfterPayDelete.remainingAmountMinor).toBe(1500000);

    // Delete Karan's Nov entry (has partial payments) -> deletes entry, payslip & linked Nov payment cleanly
    await container.services.payroll.deletePayrollEntry(adminCtx, novRow!.payrollEntryId);
    const afterNovDelete = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    expect(afterNovDelete.months.some((m) => m.period === '2026-11')).toBe(false);
    expect(afterNovDelete.months).toHaveLength(2); // Oct + Dec remain

    // Delete whole Oct payroll run cleanly
    await container.services.payroll.deletePayrollRun(adminCtx, octRow!.payrollRunId);
    const afterOctRunDelete = await container.services.payroll.getEmployeeSalaryLedger(adminCtx, empId);
    expect(afterOctRunDelete.months.some((m) => m.period === '2026-10')).toBe(false);
  });
});
