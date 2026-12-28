import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('Prisma Schema, Single-Org Migrations & Security Triggers', () => {
  const schemaText = fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8');
  const migration0001 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0001_bhawani_single_org_init/migration.sql'),
    'utf8',
  );
  const migration0002 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0002_audit_triggers_and_rls/migration.sql'),
    'utf8',
  );
  const rlsSql = fs.readFileSync(path.join(root, 'prisma/sql/rls_policies.sql'), 'utf8');
  const migration0005 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0005_remove_shifts_daywise_fixed30_decimal/migration.sql'),
    'utf8',
  );
  const migration0006 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0006_consolidate_three_roles/migration.sql'),
    'utf8',
  );
  const migration0007 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0007_detach_activity_log_user_fk_for_delete/migration.sql'),
    'utf8',
  );
  const migration0008 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0008_tab_session_idle_timeout/migration.sql'),
    'utf8',
  );
  const migration0009 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0009_advance_full_deduction_no_installments/migration.sql'),
    'utf8',
  );
  const migration0010 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0010_partial_salary_payment_date_remarks/migration.sql'),
    'utf8',
  );
  const migration0011 = fs.readFileSync(
    path.join(root, 'prisma/migrations/0011_salary_ledger_payment_allocations/migration.sql'),
    'utf8',
  );

  it('includes single-organisation models, strictly 3-role enum, fixed-30 payroll decimals & removes shifts cleanly', () => {
    const requiredModels = [
      'OrganisationSettings',
      'User',
      'UserSession',
      'InviteToken',
      'Branch',
      'Department',
      'Designation',
      'HolidayCalendar',
      'Holiday',
      'Employee',
      'EmployeeDocument',
      'PayrollPolicy',
      'SalaryComponent',
      'SalaryStructureTemplate',
      'EmployeeSalaryPackage',
      'AttendanceRecord',
      'AttendancePunch',
      'AttendanceRegularizationRequest',
      'LeaveType',
      'LeaveBalance',
      'LeaveRequest',
      'PayrollRun',
      'PayrollEntry',
      'PayrollEntryLineItem',
      'Payslip',
      'SalaryPayment',
      'EmployeeAdvance',
      'AdvanceRepayment',
      'ActivityLog',
      'NotificationOutbox',
      'LoginAttempt',
      'MfaConfiguration',
      'MfaRecoveryCode',
    ];
    for (const model of requiredModels) {
      expect(schemaText).toContain(`model ${model} {`);
    }

    expect(schemaText).not.toContain('model WorkShift {');
    expect(schemaText).not.toContain('model ShiftAssignment {');
    expect(schemaText).toContain('FIXED_30_DAYS');
    expect(schemaText).toContain('countHolidaysAsPayable');
    expect(schemaText).toContain('@db.Decimal(14, 2)');
    expect(migration0005).toContain('DROP TABLE IF EXISTS "shift_assignments"');
    expect(migration0005).toContain('DROP TABLE IF EXISTS "work_shifts"');

    expect(schemaText).toContain('enum OrgRole {');
    expect(schemaText).toContain('OWNER');
    expect(schemaText).toContain('ADMIN');
    expect(schemaText).toContain('EMPLOYEE');
    expect(schemaText).not.toContain('HR_MANAGER');
    expect(schemaText).not.toContain('ACCOUNTS_MANAGER');
    expect(migration0006).toContain(`SET "role" = 'ADMIN'`);
    expect(migration0006).toContain(`CREATE TYPE "OrgRole_new" AS ENUM ('OWNER', 'ADMIN', 'EMPLOYEE')`);
    expect(migration0007).toContain('DROP CONSTRAINT IF EXISTS "activity_logs_actorUserId_fkey"');
    expect(migration0008).toContain('sessionIdleTimeoutMinutes');
    expect(migration0009).toContain('DROP COLUMN IF EXISTS "installmentAmountMinor"');
    expect(migration0009).toContain("'PARTIALLY_RECOVERED'");
    expect(migration0010).toContain('ADD COLUMN IF NOT EXISTS "paymentDate" DATE');
    expect(migration0010).toContain('ADD COLUMN IF NOT EXISTS "remarks" TEXT');
    expect(migration0011).toContain('PaymentAllocationMode');
    expect(migration0011).toContain('ADD COLUMN IF NOT EXISTS "paymentBatchId" UUID');
    expect(migration0011).toContain('ADD COLUMN IF NOT EXISTS "finalizedAt" TIMESTAMPTZ(6)');
    expect(schemaText).toContain('enum PaymentAllocationMode {');
    expect(schemaText).toContain('paymentBatchId');
    expect(schemaText).toContain('advanceDate');
    expect(schemaText).toContain('applicableYear');
    expect(schemaText).toContain('PARTIALLY_RECOVERED');
    expect(schemaText).not.toContain('installmentAmountMinor');
    expect(schemaText).toContain('sessionIdleTimeoutMinutes');
    expect(schemaText).not.toContain('@relation("ActivityActor"');
    expect(schemaText).toContain('enum DocumentCategory {');
    expect(schemaText).toContain('enum ExitType {');
    expect(schemaText).toContain('directUrl = env("DIRECT_URL")');
  });

  it('removes multi-tenant SaaS subscription models and builds clean single-org baseline migration', () => {
    const removedModels = [
      'model Company {',
      'model CompanySetting {',
      'model CompanySubscription {',
      'model SubscriptionPlan {',
      'model CompanyMembership {',
    ];
    for (const removed of removedModels) {
      expect(schemaText).not.toContain(removed);
    }
    expect(migration0001).toContain('CREATE TABLE "organisation_settings"');
    expect(migration0001).toContain('CREATE TABLE "employee_documents"');
    expect(migration0001).not.toContain('CREATE TABLE "companies"');
    expect(migration0001).not.toContain('CREATE TABLE "company_subscriptions"');
  });

  it('enforces append-only activity_logs triggers, active payroll constraint, and Supabase RLS across all tables', () => {
    expect(migration0002).toContain('prevent_activity_log_mutation');
    expect(migration0002).toContain('BEFORE UPDATE OR DELETE ON "activity_logs"');
    expect(migration0002).toContain('uq_payroll_runs_active_period_single_org');
    expect(migration0002).toContain('ALTER TABLE "payroll_entries" ENABLE ROW LEVEL SECURITY');
    expect(migration0002).toContain('ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY');
    expect(rlsSql).toContain('prevent_activity_log_mutation');
    expect(rlsSql).toContain('ALTER TABLE "activity_logs" ENABLE ROW LEVEL SECURITY');
  });
});
