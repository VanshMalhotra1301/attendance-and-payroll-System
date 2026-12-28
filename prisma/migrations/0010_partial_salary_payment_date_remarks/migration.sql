-- Bhawani Auto Parts: Partial Salary Payment Business Date & Remarks Support
-- Preserves all historical salary_payments rows and indexes paymentDate cleanly.

ALTER TABLE "salary_payments"
  ADD COLUMN IF NOT EXISTS "paymentDate" DATE,
  ADD COLUMN IF NOT EXISTS "remarks" TEXT;

UPDATE "salary_payments"
SET "paymentDate" = COALESCE(
  ("paidAt" AT TIME ZONE 'Asia/Kolkata')::date,
  ("createdAt" AT TIME ZONE 'Asia/Kolkata')::date
)
WHERE "paymentDate" IS NULL;

ALTER TABLE "salary_payments"
  ALTER COLUMN "paymentDate" SET NOT NULL;

DROP INDEX IF EXISTS "salary_payments_employeeId_status_idx";

CREATE INDEX IF NOT EXISTS "salary_payments_employeeId_payrollRunId_status_idx"
  ON "salary_payments" ("employeeId", "payrollRunId", "status");

CREATE INDEX IF NOT EXISTS "salary_payments_paymentDate_idx"
  ON "salary_payments" ("paymentDate" DESC);
