-- Bhawani Auto Parts: Remove Installment-Based Advance Recovery & Introduce Full Month-Wise Advance Deduction
-- Safely migrates existing employee_advances data without data loss.

ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'UPI';

-- 1. Add new date, period allocation, payment method, reference, remarks, and tracking columns
ALTER TABLE "employee_advances"
  ADD COLUMN IF NOT EXISTS "advanceDate" DATE,
  ADD COLUMN IF NOT EXISTS "applicableYear" INTEGER,
  ADD COLUMN IF NOT EXISTS "applicableMonth" INTEGER,
  ADD COLUMN IF NOT EXISTS "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'CASH',
  ADD COLUMN IF NOT EXISTS "referenceNumber" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "issuedByUserId" UUID,
  ADD COLUMN IF NOT EXISTS "deductedAt" TIMESTAMPTZ(6);

-- 2. Backfill existing records cleanly using Asia/Kolkata business date
UPDATE "employee_advances"
SET
  "advanceDate" = COALESCE(
    ("disbursedAt" AT TIME ZONE 'Asia/Kolkata')::date,
    ("approvedAt" AT TIME ZONE 'Asia/Kolkata')::date,
    ("createdAt" AT TIME ZONE 'Asia/Kolkata')::date
  ),
  "referenceNumber" = COALESCE("referenceNumber", "disbursementRef"),
  "remarks" = COALESCE("remarks", NULLIF(TRIM("reason"), '')),
  "issuedByUserId" = COALESCE("issuedByUserId", "approvedByUserId"),
  "paymentMethod" = CASE
    WHEN COALESCE("disbursementRef", '') ~* 'NEFT|RTGS|BANK|IMPS|UTR' THEN 'BANK_TRANSFER'::"PaymentMethod"
    ELSE 'CASH'::"PaymentMethod"
  END,
  "remainingBalanceMinor" = CASE
    WHEN "status"::text IN ('REJECTED', 'CANCELLED', 'SETTLED') THEN 0
    ELSE "remainingBalanceMinor"
  END,
  "remainingBalanceDecimal" = CASE
    WHEN "status"::text IN ('REJECTED', 'CANCELLED', 'SETTLED') THEN 0
    ELSE "remainingBalanceDecimal"
  END,
  "deductedAt" = CASE
    WHEN "status"::text IN ('SETTLED') OR "remainingBalanceMinor" <= 0 THEN COALESCE("deductedAt", "updatedAt", NOW())
    ELSE NULL
  END;

-- 3. Resolve initial applicableYear / applicableMonth and roll unrecovered balances past any already-finalized payroll month
UPDATE "employee_advances"
SET
  "applicableYear" = EXTRACT(YEAR FROM "advanceDate")::integer,
  "applicableMonth" = EXTRACT(MONTH FROM "advanceDate")::integer
WHERE "applicableYear" IS NULL OR "applicableMonth" IS NULL;

DO $$
DECLARE
  rec RECORD;
  v_year INTEGER;
  v_month INTEGER;
  v_guard INTEGER;
  v_is_finalized BOOLEAN;
BEGIN
  FOR rec IN
    SELECT id, "applicableYear", "applicableMonth", "remainingBalanceMinor"
    FROM "employee_advances"
    WHERE "remainingBalanceMinor" > 0
  LOOP
    v_year := rec."applicableYear";
    v_month := rec."applicableMonth";
    v_guard := 0;

    LOOP
      SELECT EXISTS (
        SELECT 1 FROM "payroll_runs"
        WHERE "year" = v_year AND "month" = v_month AND "status" IN ('FINALIZED', 'PAID')
      ) INTO v_is_finalized;

      EXIT WHEN NOT v_is_finalized OR v_guard >= 24;

      IF v_month = 12 THEN
        v_year := v_year + 1;
        v_month := 1;
      ELSE
        v_month := v_month + 1;
      END IF;
      v_guard := v_guard + 1;
    END LOOP;

    IF v_year <> rec."applicableYear" OR v_month <> rec."applicableMonth" THEN
      UPDATE "employee_advances"
      SET "applicableYear" = v_year, "applicableMonth" = v_month
      WHERE id = rec.id;
    END IF;
  END LOOP;
END $$;

ALTER TABLE "employee_advances"
  ALTER COLUMN "advanceDate" SET NOT NULL,
  ALTER COLUMN "applicableYear" SET NOT NULL,
  ALTER COLUMN "applicableMonth" SET NOT NULL;

-- 4. Replace legacy AdvanceStatus enum with simple statuses (ISSUED, OUTSTANDING, PARTIALLY_RECOVERED, DEDUCTED)
ALTER TABLE "employee_advances" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "employee_advances" ALTER COLUMN "status" TYPE TEXT USING "status"::text;

UPDATE "employee_advances"
SET "status" = CASE
  WHEN "remainingBalanceMinor" <= 0 OR "status" IN ('SETTLED', 'REJECTED', 'CANCELLED') THEN 'DEDUCTED'
  WHEN "remainingBalanceMinor" < "principalAmountMinor" THEN 'PARTIALLY_RECOVERED'
  WHEN ("applicableYear" * 12 + "applicableMonth") > (EXTRACT(YEAR FROM "advanceDate")::integer * 12 + EXTRACT(MONTH FROM "advanceDate")::integer) THEN 'OUTSTANDING'
  ELSE 'ISSUED'
END;

CREATE TYPE "AdvanceStatus_new" AS ENUM ('ISSUED', 'OUTSTANDING', 'PARTIALLY_RECOVERED', 'DEDUCTED');
ALTER TABLE "employee_advances"
  ALTER COLUMN "status" TYPE "AdvanceStatus_new" USING ("status"::"AdvanceStatus_new");
ALTER TABLE "employee_advances"
  ALTER COLUMN "status" SET DEFAULT 'ISSUED'::"AdvanceStatus_new";

DROP TYPE "AdvanceStatus";
ALTER TYPE "AdvanceStatus_new" RENAME TO "AdvanceStatus";

-- 5. Remove obsolete installment and legacy approval/reason columns
ALTER TABLE "employee_advances"
  DROP COLUMN IF EXISTS "installmentAmountMinor",
  DROP COLUMN IF EXISTS "installmentAmountDecimal",
  DROP COLUMN IF EXISTS "reason",
  DROP COLUMN IF EXISTS "approvedByUserId",
  DROP COLUMN IF EXISTS "approvedAt",
  DROP COLUMN IF EXISTS "disbursedAt",
  DROP COLUMN IF EXISTS "disbursementRef";

-- 6. Add indexes for month-wise allocation and date queries
CREATE INDEX IF NOT EXISTS "employee_advances_applicableYear_applicableMonth_status_idx"
  ON "employee_advances" ("applicableYear", "applicableMonth", "status");
CREATE INDEX IF NOT EXISTS "employee_advances_advanceDate_idx"
  ON "employee_advances" ("advanceDate" DESC);
