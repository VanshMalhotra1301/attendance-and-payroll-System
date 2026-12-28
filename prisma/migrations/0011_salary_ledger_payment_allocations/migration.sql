-- Bhawani Auto Parts: Month-Wise Salary Ledger & Multi-Month Payment Allocation Support
-- Adds per-entry finalization tracking and batch payment allocation metadata cleanly without altering existing historical totals.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentAllocationMode') THEN
    CREATE TYPE "PaymentAllocationMode" AS ENUM ('SINGLE', 'OLDEST_FIRST', 'MANUAL');
  END IF;
END $$;

ALTER TABLE "payroll_entries"
  ADD COLUMN IF NOT EXISTS "status" "PayrollRunStatus" NOT NULL DEFAULT 'CALCULATED',
  ADD COLUMN IF NOT EXISTS "finalizedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "finalizedByUserId" UUID;

UPDATE "payroll_entries" AS pe
SET
  "status" = pr."status",
  "finalizedAt" = pr."finalizedAt",
  "finalizedByUserId" = pr."finalizedByUserId"
FROM "payroll_runs" AS pr
WHERE pe."payrollRunId" = pr."id";

CREATE INDEX IF NOT EXISTS "payroll_entries_employeeId_status_idx"
  ON "payroll_entries" ("employeeId", "status");

ALTER TABLE "salary_payments"
  ADD COLUMN IF NOT EXISTS "allocationMode" "PaymentAllocationMode" NOT NULL DEFAULT 'SINGLE',
  ADD COLUMN IF NOT EXISTS "paymentBatchId" UUID;

CREATE INDEX IF NOT EXISTS "salary_payments_paymentBatchId_idx"
  ON "salary_payments" ("paymentBatchId");
