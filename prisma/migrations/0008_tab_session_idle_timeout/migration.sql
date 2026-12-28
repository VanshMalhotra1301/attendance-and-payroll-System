-- Enforce strict tab-bound session timeouts and configurable idle timeout
-- (disables long-lived Remember Me defaults without dropping historical columns)

ALTER TABLE "organisation_settings"
  ADD COLUMN IF NOT EXISTS "sessionIdleTimeoutMinutes" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "organisation_settings"
  ALTER COLUMN "sessionMaxAgeMinutes" SET DEFAULT 480,
  ALTER COLUMN "rememberMeDays" SET DEFAULT 0;

UPDATE "organisation_settings"
SET "sessionMaxAgeMinutes" = LEAST("sessionMaxAgeMinutes", 480),
    "rememberMeDays" = 0
WHERE "sessionMaxAgeMinutes" > 480 OR "rememberMeDays" <> 0;
