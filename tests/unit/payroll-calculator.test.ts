import { describe, expect, it } from 'vitest';
import { asLocalDate } from '@shared/kernel';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import type { Employee, EmployeeSalaryPackage } from '@modules/employee/domain/employee';
import {
  derivePaymentSettlementStatus,
  type EmployeeAdvance,
  type PayrollPolicy,
  type SalaryComponent,
} from '@modules/payroll/domain/payroll';
import {
  buildPeriodBounds,
  calculateEmployeePayrollEntry,
  enumeratePeriodDates,
  resolveDivisorHalfDays,
  summarizeAttendanceForPayroll,
} from '@modules/payroll/domain/payroll-calculator';
import { generatePayslipPdfBytes } from '@modules/payroll/domain/payslip-pdf';

const basePolicy: PayrollPolicy = {
  id: 'pol-1',
  name: 'Configurable Standard',
  payCycleAnchorDay: 1,
  paydayOffsetDays: 5,
  prorationBasis: 'FIXED_30_DAYS',
  roundingMode: 'HALF_UP',
  overtimeMultiplierBps: 15000, // 1.5x
  lateGracePenaltyEnabled: true,
  lateCountPerHalfDay: 3,
  autoDeductApprovedAdvances: true,
  statutoryConfigJson: {
    customDivisorDays: null,
    unmarkedDaysAsPresent: true,
    dailyWorkHours: 8,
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
  defaultShiftId: 'sh-1',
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

// Monthly salary = 20,000 Basic + 10,000 HRA = 30,000 INR = 3,000,000 paise; PF = 10% of Basic = 2,000 INR = 200,000 paise
const pkg: EmployeeSalaryPackage = {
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
  opts?: { overtimeMinutes?: number; leaveRequestId?: string | null },
): AttendanceRecord {
  return {
    id: `att-${date}`,
    employeeId: 'emp-1',
    attendanceDate: asLocalDate(date),
    shiftId: 'sh-1',
    status,
    firstCheckInUtc: null,
    lastCheckOutUtc: null,
    workedMinutes: 480,
    breakMinutes: 60,
    lateMinutes: status === 'LATE' ? 25 : 0,
    overtimeMinutes: opts?.overtimeMinutes ?? 0,
    isRegularized: false,
    regularizationId: null,
    leaveRequestId: opts?.leaveRequestId ?? null,
    notes: null,
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('Phase 6 Unit: Payroll Calculator, Divisors, Leaves, Overtime, Advances & PDF', () => {
  it('supports configurable divisors: FIXED_30_DAYS, CALENDAR_DAYS, SCHEDULED_WORKING_DAYS, and customDivisorDays', () => {
    const febBounds = buildPeriodBounds(2026, 2); // Feb 2026 has 28 days, 4 Sundays
    const febDates = enumeratePeriodDates(febBounds.periodStart, febBounds.periodEnd);

    expect(
      resolveDivisorHalfDays({
        periodDates: febDates,
        prorationBasis: 'CALENDAR_DAYS',
        customDivisorDays: null,
        weeklyOffDays: [0],
        holidayDates: new Set(),
      }),
    ).toBe(56); // 28 days * 2

    expect(
      resolveDivisorHalfDays({
        periodDates: febDates,
        prorationBasis: 'FIXED_30_DAYS',
        customDivisorDays: null,
        weeklyOffDays: [0],
        holidayDates: new Set(),
      }),
    ).toBe(60); // 30 days * 2

    expect(
      resolveDivisorHalfDays({
        periodDates: febDates,
        prorationBasis: 'SCHEDULED_WORKING_DAYS',
        customDivisorDays: null,
        weeklyOffDays: [0],
        holidayDates: new Set(['2026-02-02']),
      }),
    ).toBe(46); // 28 - 4 Sundays - 1 holiday = 23 working days * 2

    expect(
      resolveDivisorHalfDays({
        periodDates: febDates,
        prorationBasis: 'CALENDAR_DAYS',
        customDivisorDays: 26,
        weeklyOffDays: [0],
        holidayDates: new Set(),
      }),
    ).toBe(52); // custom 26 days * 2
  });

  it('calculates gross earnings & deductions independently across attendance, paid/unpaid leave, half-day, OT, late penalty, bonuses & advances', () => {
    const dec = buildPeriodBounds(2026, 12);
    const decDates = enumeratePeriodDates(dec.periodStart, dec.periodEnd);

    const records: AttendanceRecord[] = [
      // Paid leave on Dec 2 -> 0 LOP
      attRec('2026-12-02', 'ON_LEAVE', { leaveRequestId: 'lr-paid' }),
      // Unpaid leave (LOP) on Dec 3 -> 1 day deduction = 1000 INR = 100,000 paise
      attRec('2026-12-03', 'ON_LEAVE', { leaveRequestId: 'lr-unpaid' }),
      // Unpaid Half-day on Dec 4 -> 0.5 day deduction = 500 INR = 50,000 paise
      attRec('2026-12-04', 'HALF_DAY'),
      // Paid Half-day leave on Dec 5 -> 0 LOP
      attRec('2026-12-05', 'HALF_DAY', { leaveRequestId: 'lr-paid' }),
      // Absent on Dec 7 -> 1 day deduction = 1000 INR = 100,000 paise
      attRec('2026-12-07', 'ABSENT'),
      // 3 LATE arrivals -> policy lateCountPerHalfDay = 3 -> 0.5 day penalty = 50,000 paise
      attRec('2026-12-08', 'LATE'),
      attRec('2026-12-09', 'LATE'),
      attRec('2026-12-10', 'LATE'),
      // 120 mins (2 hours) OT on Dec 14 -> (30000 / 30 / 8) * 1.5 * 2 = 125 * 1.5 * 2 = 375 INR = 37,500 paise
      attRec('2026-12-14', 'PRESENT', { overtimeMinutes: 120 }),
    ];

    const summary = summarizeAttendanceForPayroll({
      periodDates: decDates,
      joiningDate: emp.joiningDate,
      terminationDate: null,
      records,
      paidLeaveRequestIds: new Set(['lr-paid']),
      weeklyOffDays: [0],
      holidayDates: new Set(['2026-12-25']),
      policy: basePolicy,
    });

    const advances: EmployeeAdvance[] = [
      {
        id: 'adv-active',
        employeeId: 'emp-1',
        currency: 'INR',
        principalAmountMinor: 1000000n,
        installmentAmountMinor: 250000n, // 2,500 INR
        remainingBalanceMinor: 500000n,
        reason: 'Festival advance',
        status: 'REPAYING',
        approvedByUserId: 'u-1',
        approvedAt: new Date(),
        disbursedAt: new Date(),
        disbursementRef: 'REF-1',
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'adv-dup',
        employeeId: 'emp-1',
        currency: 'INR',
        principalAmountMinor: 400000n,
        installmentAmountMinor: 200000n,
        remainingBalanceMinor: 400000n,
        reason: 'Already deducted advance',
        status: 'DISBURSED',
        approvedByUserId: 'u-1',
        approvedAt: new Date(),
        disbursedAt: new Date(),
        disbursementRef: 'REF-2',
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];

    let seq = 1;
    const calc = calculateEmployeePayrollEntry({
      payrollEntryId: 'entry-1',
      employee: emp,
      salaryPackage: pkg,
      componentsById: components,
      policy: basePolicy,
      attendance: summary,
      eligibleAdvances: advances,
      alreadyDeductedAdvanceIds: new Set(['adv-dup']),
      manualAdjustments: [
        { code: 'BONUS', name: 'Quarterly Incentive', category: 'EARNING', amountMinor: 500000n, notes: 'Q4 target' },
        { code: 'CANTEEN', name: 'Canteen Recovery', category: 'DEDUCTION', amountMinor: 20000n, notes: null },
      ],
      generateId: () => `li-${seq++}`,
    });

    // Gross Earnings = Basic (2,000,000) + HRA (1,000,000) + OT (37,500) + Bonus (500,000) = 3,537,500 paise
    expect(calc.grossEarningsMinor).toBe(3537500n);

    // Deductions = PF (200,000) + LOP Absence & Unpaid Leave (200,000) + Half Day (50,000) + Late Penalty (50,000) + Canteen (20,000) + Advance (250,000, adv-dup skipped!)
    expect(calc.advanceDeductedMinor).toBe(250000n);
    expect(calc.totalDeductionsMinor).toBe(770000n);
    expect(calc.warnings).toContain('Skipped duplicate advance deduction for adv-dup.');

    // Strict identity: Net Payable = Gross Earnings - Total Deductions
    expect(calc.netPayMinor).toBe(calc.grossEarningsMinor - calc.totalDeductionsMinor);
    expect(calc.netPayMinor).toBe(2767500n);
  });

  it('prorates base salary components when an employee joins mid-month', () => {
    const dec = buildPeriodBounds(2026, 12); // 31 calendar days
    const decDates = enumeratePeriodDates(dec.periodStart, dec.periodEnd);
    const midMonthJoiner: Employee = {
      ...emp,
      joiningDate: asLocalDate('2026-12-17'), // Employed Dec 17..31 = 15 days out of 31
    };

    const summary = summarizeAttendanceForPayroll({
      periodDates: decDates,
      joiningDate: midMonthJoiner.joiningDate,
      terminationDate: null,
      records: [],
      paidLeaveRequestIds: new Set(),
      weeklyOffDays: [0],
      holidayDates: new Set(),
      policy: basePolicy,
    });

    expect(summary.employedDaysHalf).toBe(30); // 15 days * 2
    let seq = 1;
    const calc = calculateEmployeePayrollEntry({
      payrollEntryId: 'entry-mid',
      employee: midMonthJoiner,
      salaryPackage: pkg,
      componentsById: components,
      policy: basePolicy,
      attendance: summary,
      eligibleAdvances: [],
      alreadyDeductedAdvanceIds: new Set(),
      generateId: () => `li-${seq++}`,
    });

    // Basic prorated 15/31 of 2,000,000 = 967,742, HRA prorated 15/31 of 1,000,000 = 483,871, PF is non-prorated = 200,000
    expect(calc.grossEarningsMinor).toBe(1451613n);
    expect(calc.totalDeductionsMinor).toBe(200000n);
    expect(calc.netPayMinor).toBe(1251613n);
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
      grossEarningsMinor: 3537500,
      totalDeductionsMinor: 770000,
      netPayMinor: 2767500,
      issuedAt: '2026-12-31T10:00:00.000Z',
      snapshot: {
        companyName: 'Bhawani Auto Parts Pvt. Ltd.',
        employeeName: 'Rahul Sharma',
        employeeCode: 'BAP-002',
        departmentName: 'Operations',
        designationTitle: 'Technician',
        payableDaysHalf: 55,
        lopDaysHalf: 5,
        overtimeMinutes: 120,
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
});
