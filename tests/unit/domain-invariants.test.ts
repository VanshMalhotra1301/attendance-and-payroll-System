import { describe, expect, it } from 'vitest';
import { asLocalDate, createMoney } from '@shared/kernel';
import { computeAvailableHalfDays } from '@modules/leave/domain/leave';
import { canTransitionPayrollRun } from '@modules/payroll/domain/payroll';

describe('Domain Invariants (Phase 1)', () => {
  it('truncates money to integer minor units and normalizes currency', () => {
    const m = createMoney(4200000, 'inr');
    expect(m.amountMinor).toBe(4200000n);
    expect(m.currency).toBe('INR');
  });

  it('validates LocalDate YYYY-MM-DD format', () => {
    expect(asLocalDate('2026-12-17')).toBe('2026-12-17');
    expect(() => asLocalDate('17-12-2026')).toThrow();
  });

  it('computes available half-days accurately without floating point arithmetic', () => {
    const avail = computeAvailableHalfDays({
      id: 'lb_1',
      employeeId: 'e_1',
      leaveTypeId: 'lt_1',
      leaveYear: 2026,
      allocatedHalfDays: 30,
      carriedForwardHalfDays: 4,
      usedHalfDays: 6,
      pendingHalfDays: 2,
      version: 1,
      updatedAt: new Date(),
    });
    expect(avail).toBe(26);
  });

  it('enforces valid PayrollRun state machine transitions', () => {
    expect(canTransitionPayrollRun('DRAFT', 'CALCULATED')).toBe(true);
    expect(canTransitionPayrollRun('DRAFT', 'FINALIZED')).toBe(false);
    expect(canTransitionPayrollRun('APPROVED', 'FINALIZED')).toBe(true);
    expect(canTransitionPayrollRun('FINALIZED', 'PAID')).toBe(true);
    expect(canTransitionPayrollRun('FINALIZED', 'CALCULATED')).toBe(false);
    expect(canTransitionPayrollRun('PAID', 'VOIDED')).toBe(false);
  });
});
