import { describe, expect, it } from 'vitest';
import { asLocalDate } from '@shared/kernel';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import type { Employee, EmployeeSalaryPackage } from '@modules/employee/domain/employee';
import {
  allocatePaymentOldestFirst,
  derivePaymentSettlementStatus,
  isPayrollEntryFinalized,
  type EmployeeAdvance,
  type PayrollPolicy,
  type SalaryComponent,
} from '@modules/payroll/domain/payroll';
import {
  FIXED_DIVISOR_DAYS,
  FIXED_DIVISOR_HALF_DAYS,
  buildPeriodBounds,
  calculateEmployeePayrollEntry,
  enumeratePeriodDates,
  summarizeAttendanceForPayroll,
} from '@modules/payroll/domain/payroll-calculator';
import { generatePayslipPdfBytes } from '@modules/payroll/domain/payslip-pdf';

const basePolicy: PayrollPolicy = {
  id: 'pol-1',
  name: 'Bhawani Fixed 30-Day Standard',
  payCycleAnchorDay: 1,
  paydayOffsetDays: 5,
  prorationBasis: 'FIXED_30_DAYS',
  roundingMode: 'HALF_UP',
  countHolidaysAsPayable: false,
  countPaidLeaveAsPayable: true,
  countWeeklyOffsAsPayable: false,
  autoDeductApprovedAdvances: true,
  statutoryConfigJson: {
    unmarkedDaysAsPresent: false,
  },
  isDefault: true,
  isActive: true,
  effectiveFrom: asLocalDate('2026-01-01'),
  version: 1,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const components = new Map<string, SalaryComponent>([
  [
    'c-basic',
    {
      id: 'c-basic',
      code: 'BASIC',
      name: 'Basic Salary',
      category: 'EARNING',
      calcType: 'FIXED',
      defaultBasisPoints: null,
      isProrated: true,
      isTaxable: true,
      displayOrder: 1,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ],
  [
    'c-hra',
    {
      id: 'c-hra',
      code: 'HRA',
      name: 'House Rent Allowance',
      category: 'EARNING',
      calcType: 'PERCENT_OF_BASIC',
      defaultBasisPoints: 5000,
      isProrated: true,
      isTaxable: true,
      displayOrder: 2,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ],
  [
    'c-pf',
    {
      id: 'c-pf',
      code: 'PF_EMP',
      name: 'Provident Fund',
      category: 'DEDUCTION',
      calcType: 'PERCENT_OF_BASIC',
      defaultBasisPoints: 1000,
      isProrated: false,
      isTaxable: false,
      displayOrder: 10,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ],
]);

const emp: Employee = {
  id: 'emp-1',
  employeeCode: 'E-001',
  firstName: 'Asha',
  lastName: 'Verma',
  workEmail: 'asha@example.com',
  phone: null,
  branchId: 'br-1',
  departmentId: null,
  designationId: null,
  managerId: null,
  employmentType: 'FULL_TIME',
  status: 'ACTIVE',
  joiningDate: asLocalDate('2025-01-01'),
  terminationDate: null,
  bankAccountMasked: null,
  bankIfscOrRouting: null,
  taxProfileJson: null,
  version: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function flatPkg(monthlyMinor: bigint): EmployeeSalaryPackage {
  return {
    id: 'pkg-flat',
    employeeId: 'emp-1',
    templateId: null,
    currency: 'INR',
    monthlyCtcMinor: monthlyMinor,
    effectiveFrom: asLocalDate('2026-01-01'),
    effectiveTo: null,
    items: [
      {
        id: 'i-flat',
        packageId: 'pkg-flat',
        componentId: 'c-basic',
        calcType: 'FIXED',
        amountMinor: monthlyMinor,
        basisPoints: null,
      },
    ],
    version: 1,
    createdByUserId: 'u-1',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// Monthly salary = 20,000 Basic + 10,000 HRA = 30,000 INR = 3,000,000 paise; PF = 10% of Basic = 2,000 INR = 200,000 paise
const pkg30kWithPf: EmployeeSalaryPackage = {
  id: 'pkg-1',
  employeeId: 'emp-1',
  templateId: null,
  currency: 'INR',
  monthlyCtcMinor: 3000000n,
  effectiveFrom: asLocalDate('2026-01-01'),
  effectiveTo: null,
  items: [
    {
      id: 'i-1',
      packageId: 'pkg-1',
      componentId: 'c-basic',
      calcType: 'FIXED',
      amountMinor: 2000000n,
      basisPoints: null,
    },
    {
      id: 'i-2',
      packageId: 'pkg-1',
      componentId: 'c-hra',
      calcType: 'PERCENT_OF_BASIC',
      amountMinor: null,
      basisPoints: 5000,
    },
    {
      id: 'i-3',
      packageId: 'pkg-1',
      componentId: 'c-pf',
      calcType: 'PERCENT_OF_BASIC',
      amountMinor: null,
      basisPoints: 1000,
    },
  ],
  version: 1,
  createdByUserId: 'u-1',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function attRec(
  date: string,
  status: AttendanceRecord['status'],
  leaveRequestId: string | null = null,
): AttendanceRecord {
  return {
    id: `att-${date}`,
    employeeId: 'emp-1',
    attendanceDate: asLocalDate(date),
    status,
    firstCheckInUtc: null,
    lastCheckOutUtc: null,
    isRegularized: false,
    regularizationId: null,
    leaveRequestId,
    notes: null,
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('Fixed 30-Day Salary & Day-Wise Payroll Calculator Unit Tests', () => {
  it('always uses fixed 30-day divisor across 28, 30, and 31-day months for ₹15,000 -> ₹500/day', () => {
    expect(FIXED_DIVISOR_DAYS).toBe(30);
    expect(FIXED_DIVISOR_HALF_DAYS).toBe(60);

    const pkg15k = flatPkg(1500000n); // ₹15,000.00

    const scenarios: ReadonlyArray<{
      year: number;
      month: number;
      presentDays: number;
      halfDays: number;
      expectedSalaryMinor: bigint;
    }> = [
      { year: 2026, month: 12, presentDays: 20, halfDays: 0, expectedSalaryMinor: 1000000n }, // 20 * 500 = 10,000
      { year: 2026, month: 12, presentDays: 25, halfDays: 0, expectedSalaryMinor: 1250000n }, // 25 * 500 = 12,500
      { year: 2026, month: 2, presentDays: 28, halfDays: 0, expectedSalaryMinor: 1400000n }, // Feb 28 * 500 = 14,000
      { year: 2026, month: 4, presentDays: 30, halfDays: 0, expectedSalaryMinor: 1500000n }, // Apr 30 * 500 = 15,000
      { year: 2026, month: 12, presentDays: 31, halfDays: 0, expectedSalaryMinor: 1550000n }, // Dec 31 * 500 = 15,500
      { year: 2026, month: 12, presentDays: 20, halfDays: 1, expectedSalaryMinor: 1025000n }, // 20.5 * 500 = 10,250
    ];

    for (const s of scenarios) {
      const bounds = buildPeriodBounds(s.year, s.month);
      const dates = enumeratePeriodDates(bounds.periodStart, bounds.periodEnd);
      const records: AttendanceRecord[] = dates.slice(0, s.presentDays).map((d) => attRec(d, 'PRESENT'));
      for (let i = 0; i < s.halfDays; i++) {
        records.push(attRec(dates[s.presentDays + i]!, 'HALF_DAY'));
      }

      const summary = summarizeAttendanceForPayroll({
        periodDates: dates,
        joiningDate: emp.joiningDate,
        terminationDate: null,
        records,
        paidLeaveRequestIds: new Set(),
        weeklyOffDays: [],
        holidayDates: new Set(),
        policy: basePolicy,
      });

      expect(summary.payableDaysHalf).toBe(s.presentDays * 2 + s.halfDays);

      let seq = 1;
      const calc = calculateEmployeePayrollEntry({
        payrollEntryId: `entry-${s.year}-${s.month}-${s.presentDays}`,
        employee: emp,
        salaryPackage: pkg15k,
        componentsById: components,
        policy: basePolicy,
        attendance: summary,
        eligibleAdvances: [],
        alreadyDeductedAdvanceIds: new Set(),
        generateId: () => `li-${seq++}`,
      });

      expect(calc.dailySalaryMinor).toBe(50000n); // ₹500.00/day ALWAYS
      expect(calc.attendanceSalaryMinor).toBe(s.expectedSalaryMinor);
      expect(calc.netPayMinor).toBe(s.expectedSalaryMinor);
    }
  });

  it('applies paid/unpaid leave & configurable holiday rules, bonuses, deductions, and advance recovery cleanly', () => {
    const dec = buildPeriodBounds(2026, 12);
    const decDates = enumeratePeriodDates(dec.periodStart, dec.periodEnd);

    // All 31 December days explicitly accounted:
    // - 3 Sundays (Dec 6, 13, 20) weeklyOff -> 0 payable
    // - Dec 25 Holiday -> 0 payable when countHolidaysAsPayable=false (+1d when true)
    // - Dec 26 Half Day -> 0.5 payable
    // - Dec 27 Paid Leave -> 1.0 payable (countPaidLeaveAsPayable=true)
    // - Dec 28 Unpaid Leave -> 0.0 payable
    // - Dec 29 Absent -> 0.0 payable
    // - Remaining 23 weekdays PRESENT -> 23.0 payable
    const excluded = new Set([
      '2026-12-06',
      '2026-12-13',
      '2026-12-20',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
    ]);
    const cleanRecords: AttendanceRecord[] = [
      ...decDates.filter((d) => !excluded.has(d)).map((d) => attRec(d, 'PRESENT')), // 23.0 payable
      attRec('2026-12-26', 'HALF_DAY'), // +0.5 payable
      attRec('2026-12-27', 'LEAVE', 'lr-paid'), // +1.0 payable
      attRec('2026-12-28', 'LEAVE', 'lr-unpaid'), // +0.0 payable
      attRec('2026-12-29', 'ABSENT'), // +0.0 payable
      attRec('2026-12-25', 'HOLIDAY'), // +0.0 unless holiday payable enabled
    ];

    const unpaidHolidaysSummary = summarizeAttendanceForPayroll({
      periodDates: decDates,
      joiningDate: emp.joiningDate,
      terminationDate: null,
      records: cleanRecords,
      paidLeaveRequestIds: new Set(['lr-paid']),
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
      policy: basePolicy,
    });

    // 23 PRESENT + 0.5 HALF_DAY + 1 PAID_LEAVE = 24.5 payable days (49 half-days)
    expect(unpaidHolidaysSummary.presentDays).toBe(23);
    expect(unpaidHolidaysSummary.halfDays).toBe(1);
    expect(unpaidHolidaysSummary.paidLeaveDaysHalf).toBe(2);
    expect(unpaidHolidaysSummary.unpaidLeaveDaysHalf).toBe(2);
    expect(unpaidHolidaysSummary.absentDays).toBe(1);
    expect(unpaidHolidaysSummary.holidayDays).toBe(1);
    expect(unpaidHolidaysSummary.weeklyOffsCount).toBe(3);
    expect(unpaidHolidaysSummary.payableDaysHalf).toBe(49);

    // With countHolidaysAsPayable = true -> Dec 25 holiday adds +1.0 day (51 half-days)
    const paidHolidaySummary = summarizeAttendanceForPayroll({
      periodDates: decDates,
      joiningDate: emp.joiningDate,
      terminationDate: null,
      records: cleanRecords,
      paidLeaveRequestIds: new Set(['lr-paid']),
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
      policy: { ...basePolicy, countHolidaysAsPayable: true },
    });
    expect(paidHolidaySummary.payableDaysHalf).toBe(51);

    const advances: EmployeeAdvance[] = [
      {
        id: 'adv-active',
        employeeId: 'emp-1',
        currency: 'INR',
        principalAmountMinor: 250000n, // ₹2,500 full one-shot deduction
        remainingBalanceMinor: 250000n,
        advanceDate: asLocalDate('2026-12-10'),
        applicableYear: 2026,
        applicableMonth: 12,
        paymentMethod: 'BANK_TRANSFER',
        referenceNumber: 'REF-1',
        remarks: 'Festival advance',
        status: 'ISSUED',
        issuedByUserId: 'u-1',
        deductedAt: null,
        version: 1,
        createdAt: new Date('2026-12-10T09:00:00Z'),
        updatedAt: new Date('2026-12-10T09:00:00Z'),
      },
      {
        id: 'adv-dup',
        employeeId: 'emp-1',
        currency: 'INR',
        principalAmountMinor: 400000n,
        remainingBalanceMinor: 400000n,
        advanceDate: asLocalDate('2026-12-11'),
        applicableYear: 2026,
        applicableMonth: 12,
        paymentMethod: 'CASH',
        referenceNumber: 'REF-2',
        remarks: 'Already deducted advance',
        status: 'ISSUED',
        issuedByUserId: 'u-1',
        deductedAt: null,
        version: 1,
        createdAt: new Date('2026-12-11T09:00:00Z'),
        updatedAt: new Date('2026-12-11T09:00:00Z'),
      },
      {
        id: 'adv-future-jan',
        employeeId: 'emp-1',
        currency: 'INR',
        principalAmountMinor: 300000n,
        remainingBalanceMinor: 300000n,
        advanceDate: asLocalDate('2027-01-05'),
        applicableYear: 2027,
        applicableMonth: 1,
        paymentMethod: 'UPI',
        referenceNumber: 'UPI-JAN',
        remarks: 'January advance',
        status: 'ISSUED',
        issuedByUserId: 'u-1',
        deductedAt: null,
        version: 1,
        createdAt: new Date('2027-01-05T09:00:00Z'),
        updatedAt: new Date('2027-01-05T09:00:00Z'),
      },
    ];

    let seq = 1;
    const calc = calculateEmployeePayrollEntry({
      payrollEntryId: 'entry-1',
      runYear: 2026,
      runMonth: 12,
      employee: emp,
      salaryPackage: pkg30kWithPf, // ₹30,000 -> ₹1,000/day
      componentsById: components,
      policy: basePolicy,
      attendance: unpaidHolidaysSummary, // 24.5 payable days -> ₹24,500 attendance salary
      eligibleAdvances: advances,
      alreadyDeductedAdvanceIds: new Set(['adv-dup']),
      manualAdjustments: [
        { code: 'BONUS', name: 'Quarterly Incentive', category: 'EARNING', amountMinor: 500000n, notes: 'Q4 target' },
        { code: 'CANTEEN', name: 'Canteen Recovery', category: 'DEDUCTION', amountMinor: 20000n, notes: null },
      ],
      generateId: () => `li-${seq++}`,
    });

    // Monthly ₹30,000 -> Daily ₹1,000 -> Attendance Salary = 24.5 * ₹1,000 = ₹24,500 (2,450,000 paise)
    expect(calc.dailySalaryMinor).toBe(100000n);
    expect(calc.attendanceSalaryMinor).toBe(2450000n);
    expect(calc.bonusMinor).toBe(500000n);
    expect(calc.grossEarningsMinor).toBe(2950000n); // 24,500 + 5,000 bonus

    // Deductions = PF (200,000) + Canteen (20,000) + Full Dec Advance (250,000) = 470,000 paise; Jan advance skipped
    expect(calc.advanceDeductedMinor).toBe(250000n);
    expect(calc.otherDeductionsMinor).toBe(220000n);
    expect(calc.totalDeductionsMinor).toBe(470000n);
    expect(calc.warnings).toContain('Skipped duplicate advance deduction for adv-dup.');
    expect(calc.advancePlans).toEqual([{ advanceId: 'adv-active', amountMinor: 250000n }]);

    // Strict identity: Net Payable = Gross Earnings - Total Deductions
    expect(calc.netPayMinor).toBe(2480000n);
  });

  it('deducts entire advance in one go (₹15,000 - ₹5,000 = ₹10,000) and caps partial deduction without negative salary', () => {
    const pkg15k = flatPkg(1500000n);
    const bounds = buildPeriodBounds(2026, 12);
    const dates = enumeratePeriodDates(bounds.periodStart, bounds.periodEnd);

    const summary30 = summarizeAttendanceForPayroll({
      periodDates: dates,
      joiningDate: emp.joiningDate,
      terminationDate: null,
      records: dates.slice(0, 30).map((d) => attRec(d, 'PRESENT')),
      paidLeaveRequestIds: new Set(),
      weeklyOffDays: [],
      holidayDates: new Set(),
      policy: basePolicy,
    });

    const adv5k: EmployeeAdvance = {
      id: 'adv-5k',
      employeeId: 'emp-1',
      currency: 'INR',
      principalAmountMinor: 500000n,
      remainingBalanceMinor: 500000n,
      advanceDate: asLocalDate('2026-12-12'),
      applicableYear: 2026,
      applicableMonth: 12,
      paymentMethod: 'CASH',
      referenceNumber: null,
      remarks: 'Full December advance',
      status: 'ISSUED',
      issuedByUserId: 'u-1',
      deductedAt: null,
      version: 1,
      createdAt: new Date('2026-12-12T08:00:00Z'),
      updatedAt: new Date('2026-12-12T08:00:00Z'),
    };

    let seq = 1;
    const fullCalc = calculateEmployeePayrollEntry({
      payrollEntryId: 'entry-full',
      runYear: 2026,
      runMonth: 12,
      employee: emp,
      salaryPackage: pkg15k,
      componentsById: components,
      policy: basePolicy,
      attendance: summary30,
      eligibleAdvances: [adv5k],
      alreadyDeductedAdvanceIds: new Set(),
      generateId: () => `full-${seq++}`,
    });
    expect(fullCalc.dailySalaryMinor).toBe(50000n);
    expect(fullCalc.attendanceSalaryMinor).toBe(1500000n);
    expect(fullCalc.advanceDeductedMinor).toBe(500000n);
    expect(fullCalc.netPayMinor).toBe(1000000n); // ₹10,000 net payable
    expect(
      fullCalc.lineItems.some((li) => li.code === 'ADV_REC' && li.name.includes('2026-12-12')),
    ).toBe(true);

    // Insufficient salary case: 6 present days * ₹500 = ₹3,000 salary, ₹5,000 advance -> deduct ₹3,000, net ₹0
    const summary6 = summarizeAttendanceForPayroll({
      periodDates: dates,
      joiningDate: emp.joiningDate,
      terminationDate: null,
      records: dates.slice(0, 6).map((d) => attRec(d, 'PRESENT')),
      paidLeaveRequestIds: new Set(),
      weeklyOffDays: [],
      holidayDates: new Set(),
      policy: basePolicy,
    });

    const partialCalc = calculateEmployeePayrollEntry({
      payrollEntryId: 'entry-partial',
      runYear: 2026,
      runMonth: 12,
      employee: emp,
      salaryPackage: pkg15k,
      componentsById: components,
      policy: basePolicy,
      attendance: summary6,
      eligibleAdvances: [adv5k],
      alreadyDeductedAdvanceIds: new Set(),
      generateId: () => `part-${seq++}`,
    });
    expect(partialCalc.attendanceSalaryMinor).toBe(300000n);
    expect(partialCalc.advanceDeductedMinor).toBe(300000n);
    expect(partialCalc.netPayMinor).toBe(0n); // Never negative!
    expect(partialCalc.advancePlans).toEqual([{ advanceId: 'adv-5k', amountMinor: 300000n }]);
    expect(partialCalc.warnings.some((w) => w.includes('carrying forward 2000.00'))).toBe(true);
  });

  it('derives PENDING, PARTIAL, and PAID settlement statuses and generates valid PDF binary slips', () => {
    expect(derivePaymentSettlementStatus(100000n, 0n, false)).toBe('PENDING');
    expect(derivePaymentSettlementStatus(100000n, 0n, true)).toBe('PENDING');
    expect(derivePaymentSettlementStatus(100000n, 45000n, true)).toBe('PARTIAL');
    expect(derivePaymentSettlementStatus(100000n, 100000n, true)).toBe('PAID');

    const pdfBytes = generatePayslipPdfBytes({
      payslipNumber: 'BAP-202612-BAP002',
      year: 2026,
      month: 12,
      currency: 'INR',
      grossEarningsMinor: 3150000,
      totalDeductionsMinor: 470000,
      netPayMinor: 2680000,
      issuedAt: '2026-12-31T10:00:00.000Z',
      snapshot: {
        companyName: 'Bhawani Auto Parts Pvt. Ltd.',
        employeeName: 'Rahul Sharma',
        employeeCode: 'BAP-002',
        departmentName: 'Operations',
        designationTitle: 'Technician',
        monthlySalaryMinor: 3000000,
        dailySalaryMinor: 100000,
        payableDaysHalf: 53,
        lopDaysHalf: 7,
        divisorDays: 30,
        lineItems: [
          { code: 'BASIC', name: 'Basic Salary', category: 'EARNING', amountMinor: 2000000 },
          { code: 'ADV_REC', name: 'Advance Recovery', category: 'DEDUCTION', amountMinor: 250000 },
        ],
      },
    });

    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('BAP-202612-BAP002');
    expect(pdfText).toContain('Bhawani Auto Parts Pvt. Ltd.');
    expect(pdfText).toContain('Rahul Sharma');
    expect(pdfText).toContain('NET PAYABLE');
    expect(pdfText.trim().endsWith('%%EOF')).toBe(true);
  });

  it('allocates accumulated pending salary payments oldest unpaid month first (FIFO) without overpaying', () => {
    const candidates = [
      {
        payrollEntryId: 'ent-dec',
        payrollRunId: 'run-dec',
        year: 2026,
        month: 12,
        remainingAmountMinor: 1500000n,
      },
      {
        payrollEntryId: 'ent-oct',
        payrollRunId: 'run-oct',
        year: 2026,
        month: 10,
        remainingAmountMinor: 1500000n,
      },
      {
        payrollEntryId: 'ent-nov',
        payrollRunId: 'run-nov',
        year: 2026,
        month: 11,
        remainingAmountMinor: 1400000n,
      },
    ];

    // Total pending ₹44,000 -> pay ₹20,000 FIFO -> Oct ₹15,000 settled, Nov ₹5,000 partial (₹9,000 left)
    const allocs = allocatePaymentOldestFirst(candidates, 2000000n);
    expect(allocs).toHaveLength(2);
    expect(allocs[0]).toMatchObject({
      payrollEntryId: 'ent-oct',
      year: 2026,
      month: 10,
      amountMinor: 1500000n,
      remainingBeforeMinor: 1500000n,
      remainingAfterMinor: 0n,
    });
    expect(allocs[1]).toMatchObject({
      payrollEntryId: 'ent-nov',
      year: 2026,
      month: 11,
      amountMinor: 500000n,
      remainingBeforeMinor: 1400000n,
      remainingAfterMinor: 900000n,
    });

    expect(isPayrollEntryFinalized({ status: 'CALCULATED', finalizedAt: null })).toBe(false);
    expect(isPayrollEntryFinalized({ status: 'FINALIZED', finalizedAt: new Date() })).toBe(true);
    expect(isPayrollEntryFinalized({ status: 'PAID', finalizedAt: new Date() })).toBe(true);
  });
});
