-- Non-destructive overhaul migration for Bhawani Auto Parts:
-- 1. Remove shift-based tables & columns (work_shifts, shift_assignments, defaultShiftId, shiftId, timing metrics)
-- 2. Migrate AttendanceStatus to pure day-wise values (PRESENT, ABSENT, HALF_DAY, LEAVE, HOLIDAY)
-- 3. Enforce FIXED_30_DAYS payroll basis + configurable holiday/leave/weekly-off flags
-- 4. Add PostgreSQL DECIMAL(14,2) / DECIMAL(6,2) financial & day-count columns with safe backfill

-- 1) Update AttendanceStatus enum safely preserving all existing rows
CREATE TYPE "AttendanceStatus_new" AS ENUM ('PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE', 'HOLIDAY');
ALTER TABLE "attendance_records"
  ALTER COLUMN "status" TYPE "AttendanceStatus_new"
  USING (
    CASE "status"::text
      WHEN 'LATE' THEN 'PRESENT'
      WHEN 'ON_LEAVE' THEN 'LEAVE'
      WHEN 'WEEKLY_OFF' THEN 'HOLIDAY'
      WHEN 'MISSED_PUNCH' THEN 'ABSENT'
      ELSE "status"::text
    END
  )::"AttendanceStatus_new";
DROP TYPE "AttendanceStatus";
ALTER TYPE "AttendanceStatus_new" RENAME TO "AttendanceStatus";

-- 2) Update PunchType enum safely (CHECK_IN, CHECK_OUT)
CREATE TYPE "PunchType_new" AS ENUM ('CHECK_IN', 'CHECK_OUT');
ALTER TABLE "attendance_punches"
  ALTER COLUMN "punchType" TYPE "PunchType_new"
  USING (
    CASE "punchType"::text
      WHEN 'BREAK_START' THEN 'CHECK_OUT'
      WHEN 'BREAK_END' THEN 'CHECK_IN'
      ELSE "punchType"::text
    END
  )::"PunchType_new";
DROP TYPE "PunchType";
ALTER TYPE "PunchType_new" RENAME TO "PunchType";

-- 3) Update ProrationBasis enum cleanly to FIXED_30_DAYS
ALTER TABLE "payroll_policies" ALTER COLUMN "prorationBasis" DROP DEFAULT;
CREATE TYPE "ProrationBasis_new" AS ENUM ('FIXED_30_DAYS');
ALTER TABLE "payroll_policies"
  ALTER COLUMN "prorationBasis" TYPE "ProrationBasis_new"
  USING ('FIXED_30_DAYS'::"ProrationBasis_new");
DROP TYPE "ProrationBasis";
ALTER TYPE "ProrationBasis_new" RENAME TO "ProrationBasis";
ALTER TABLE "payroll_policies" ALTER COLUMN "prorationBasis" SET DEFAULT 'FIXED_30_DAYS';

-- 4) Safely remove shift foreign keys, columns, and shift tables
ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_defaultShiftId_fkey";
ALTER TABLE "employees" DROP COLUMN IF EXISTS "defaultShiftId";

ALTER TABLE "attendance_records" DROP CONSTRAINT IF EXISTS "attendance_records_shiftId_fkey";
ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "shiftId",
  DROP COLUMN IF EXISTS "workedMinutes",
  DROP COLUMN IF EXISTS "breakMinutes",
  DROP COLUMN IF EXISTS "lateMinutes",
  DROP COLUMN IF EXISTS "overtimeMinutes";

DROP TABLE IF EXISTS "shift_assignments";
DROP TABLE IF EXISTS "work_shifts";

-- 5) Update payroll_policies for fixed-30-day & holiday/leave configurability
ALTER TABLE "payroll_policies"
  DROP COLUMN IF EXISTS "overtimeMultiplierBps",
  DROP COLUMN IF EXISTS "lateGracePenaltyEnabled",
  DROP COLUMN IF EXISTS "lateCountPerHalfDay",
  ADD COLUMN IF NOT EXISTS "countHolidaysAsPayable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "countPaidLeaveAsPayable" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "countWeeklyOffsAsPayable" BOOLEAN NOT NULL DEFAULT false;

-- 6) Add DECIMAL(14,2) & day-count financial columns with full backfill
ALTER TABLE "employee_salary_packages"
  ADD COLUMN IF NOT EXISTS "monthlyCtcDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "dailyRateDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "employee_salary_packages"
SET
  "monthlyCtcDecimal" = ROUND(("monthlyCtcMinor"::numeric / 100.0), 2),
  "dailyRateDecimal" = ROUND(("monthlyCtcMinor"::numeric / 3000.0), 2);

ALTER TABLE "payroll_runs"
  ADD COLUMN IF NOT EXISTS "totalGrossDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "totalDeductionsDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "totalNetDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "payroll_runs"
SET
  "totalGrossDecimal" = ROUND(("totalGrossMinor"::numeric / 100.0), 2),
  "totalDeductionsDecimal" = ROUND(("totalDeductionsMinor"::numeric / 100.0), 2),
  "totalNetDecimal" = ROUND(("totalNetMinor"::numeric / 100.0), 2);

ALTER TABLE "payroll_entries"
  DROP COLUMN IF EXISTS "overtimeMinutes",
  ADD COLUMN IF NOT EXISTS "monthlySalaryMinor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "monthlySalaryDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "dailySalaryMinor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "dailySalaryDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "presentDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "halfDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "absentDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "paidLeaveDaysHalf" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "unpaidLeaveDaysHalf" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "holidayDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "payableDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "attendanceSalaryMinor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "attendanceSalaryDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "bonusMinor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "bonusDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "otherDeductionsMinor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "otherDeductionsDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "grossEarningsDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "totalDeductionsDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "advanceDeductedDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "netPayDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "payroll_entries"
SET
  "payableDays" = ROUND(("payableDaysHalf"::numeric / 2.0), 2),
  "grossEarningsDecimal" = ROUND(("grossEarningsMinor"::numeric / 100.0), 2),
  "totalDeductionsDecimal" = ROUND(("totalDeductionsMinor"::numeric / 100.0), 2),
  "advanceDeductedDecimal" = ROUND(("advanceDeductedMinor"::numeric / 100.0), 2),
  "netPayDecimal" = ROUND(("netPayMinor"::numeric / 100.0), 2);

ALTER TABLE "payroll_entry_line_items"
  ADD COLUMN IF NOT EXISTS "amountDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "payroll_entry_line_items"
SET "amountDecimal" = ROUND(("amountMinor"::numeric / 100.0), 2);

ALTER TABLE "payslips"
  ADD COLUMN IF NOT EXISTS "grossEarningsDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "totalDeductionsDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "netPayDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "payslips"
SET
  "grossEarningsDecimal" = ROUND(("grossEarningsMinor"::numeric / 100.0), 2),
  "totalDeductionsDecimal" = ROUND(("totalDeductionsMinor"::numeric / 100.0), 2),
  "netPayDecimal" = ROUND(("netPayMinor"::numeric / 100.0), 2);

ALTER TABLE "salary_payments"
  ADD COLUMN IF NOT EXISTS "amountDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "salary_payments"
SET "amountDecimal" = ROUND(("amountMinor"::numeric / 100.0), 2);

ALTER TABLE "employee_advances"
  ADD COLUMN IF NOT EXISTS "principalAmountDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "installmentAmountDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "remainingBalanceDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "employee_advances"
SET
  "principalAmountDecimal" = ROUND(("principalAmountMinor"::numeric / 100.0), 2),
  "installmentAmountDecimal" = ROUND(("installmentAmountMinor"::numeric / 100.0), 2),
  "remainingBalanceDecimal" = ROUND(("remainingBalanceMinor"::numeric / 100.0), 2);

ALTER TABLE "advance_repayments"
  ADD COLUMN IF NOT EXISTS "amountDecimal" DECIMAL(14,2) NOT NULL DEFAULT 0;

UPDATE "advance_repayments"
SET "amountDecimal" = ROUND(("amountMinor"::numeric / 100.0), 2);
