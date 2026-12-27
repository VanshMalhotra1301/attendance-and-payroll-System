-- Consolidate bhawani-auto-parts user roles cleanly from 5 roles to 3 roles:
-- OWNER, ADMIN, EMPLOYEE
-- Migrates any existing HR_MANAGER and ACCOUNTS_MANAGER accounts -> ADMIN
-- Preserves all users, password hashes, employee profiles, sessions, attendance, payroll & audit history.

-- 1) Promote existing HR_MANAGER and ACCOUNTS_MANAGER rows to ADMIN cleanly
UPDATE "users"
SET "role" = 'ADMIN'
WHERE "role"::text IN ('HR_MANAGER', 'ACCOUNTS_MANAGER');

UPDATE "invite_tokens"
SET "role" = 'ADMIN'
WHERE "role"::text IN ('HR_MANAGER', 'ACCOUNTS_MANAGER');

-- 2) Recreate PostgreSQL enum "OrgRole" with strictly OWNER, ADMIN, EMPLOYEE
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "invite_tokens" ALTER COLUMN "role" DROP DEFAULT;

CREATE TYPE "OrgRole_new" AS ENUM ('OWNER', 'ADMIN', 'EMPLOYEE');

ALTER TABLE "users"
  ALTER COLUMN "role" TYPE "OrgRole_new"
  USING ("role"::text::"OrgRole_new");

ALTER TABLE "invite_tokens"
  ALTER COLUMN "role" TYPE "OrgRole_new"
  USING ("role"::text::"OrgRole_new");

DROP TYPE "OrgRole";
ALTER TYPE "OrgRole_new" RENAME TO "OrgRole";

ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'EMPLOYEE';
ALTER TABLE "invite_tokens" ALTER COLUMN "role" SET DEFAULT 'EMPLOYEE';
