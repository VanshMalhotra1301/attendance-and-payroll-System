# Phase 9 Security, Organisation Simplification & Production Readiness Report

> **Organisation:** Bhawani Auto Parts Pvt. Ltd. (`INR` · `Asia/Kolkata`)  
> **Scope:** Single-Organisation Internal Attendance, Leave, HR & Payroll Management System  
> **Database Mode:** Offline Schema + In-Memory Repository Mode (`ADAPTER_MODE=memory`, zero live PostgreSQL/Supabase connections in Phase 9)

---

## 1. Architecture Simplification Summary (Single-Organisation Pivot)

All commercial SaaS and external multi-tenant abstractions from earlier phases were removed while preserving clean modular monolith boundaries (`presentation -> application -> domain -> repository <- infrastructure`):

- **Removed Modules & SaaS Abstractions:**
  - Deleted `src/modules/platform`, `src/features/platform`, `src/app/(platform)/super-admin`, `src/app/(public)/register`, `src/app/(tenant)/select-workspace`, `src/app/api/v1/platform/**`, `src/app/api/v1/auth/register-company`, `src/app/api/v1/auth/switch-company`, `src/shared/contracts/platform.ts`, `src/infrastructure/persistence/memory/platform-identity.memory-repo.ts`, `prisma/migrations/0003_subscriptions_unlimited_and_hardening`, and `tests/integration/tenant-isolation.test.ts`.
  - Renamed route group `src/app/(tenant)` to `src/app/(portal)` and stripped `companyId`, `CompanyMembership`, `PlatformContext`, `TenantContext`, `SubscriptionPlan`, `CompanySubscription`, and seat-quota gating across domain entities, repositories, services, contracts, and APIs.
  - Replaced execution context with `OrgContext` / `ActorContext` (`src/shared/kernel/context.ts`) derived exclusively on the backend from verified HMAC session tokens.
- **Preserved Structure:** Branch (`Sector 63 Noida HQ`, `Manesar Warehouse`), Department, Designation, WorkShift, HolidayCalendar/Holiday, Employee, Attendance, Leave, Payroll, Payslip, SalaryPayment, EmployeeAdvance, Notification, and Audit modules remain intact and decoupled behind repository interfaces.

---

## 2. Database Schema & Offline SQL Updates

- **[prisma/schema.prisma](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/prisma/schema.prisma):**
  - Replaced `PlatformRole` / `CompanyRole` with `OrgRole` (`OWNER`, `ADMIN`, `HR_MANAGER`, `ACCOUNTS_MANAGER`, `EMPLOYEE`).
  - Added singleton `OrganisationSettings` model (`businessName`, `legalName`, `logoUrl`, `address`, `phone`, `officialEmail`, `contactPersonName`, `website`, `gstin`, `currency`, `timezone`, `dateFormat`, `timeFormat`, `fiscalYearStartMonth`, `workingDaysJson`, `weeklyOffDaysJson`, `standardWorkingHoursPerDay`, `payslipPrefix`).
  - Added `User.role`, direct `User.employeeId`, `grantedPermissionsJson`, and `revokedPermissionsJson`.
  - Added `EmployeeDocument` (`DocumentCategory` enum, SHA-256 checksum, metadata) and extended `Employee` with `personalEmail`, `dateOfBirth`, `gender`, `bloodGroup`, `permanentAddress`, `emergencyContactRelation`, `lastWorkingDate`, `exitType` (`ExitType`), `exitReason`, `exitNotes`, and `archivedAt`.
  - Added `ActivityLog.module` for module-level audit filtering.
- **[prisma/migrations/0003_bhawani_single_org_and_roles/migration.sql](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/prisma/migrations/0003_bhawani_single_org_and_roles/migration.sql)** and **[prisma/sql/rls_policies.sql](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/prisma/sql/rls_policies.sql):**
  - Created offline migration DDL and PostgreSQL `prevent_activity_log_mutation()` trigger enforcing append-only `activity_logs` immutability plus single-org partial unique index `uq_payroll_runs_active_period_single_org`.
  - Validated offline via `npm run prisma:validate`.

---

## 3. Role-Based Access Control (5 Roles + Explicit Grants)

Implemented centrally in **[src/shared/security/permissions.ts](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/src/shared/security/permissions.ts)** and enforced in both API guards (**[src/server/auth/guards.ts](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/src/server/auth/guards.ts)**) and every application service:

| Role | Default Scope | Restricted by Default Unless Explicitly Granted |
| --- | --- | --- |
| `OWNER` | Full system access (users/roles, org settings, HR, attendance, payroll, payments, all 10 reports, audit logs, owner JSON backup export) | Protected from revoking own `users:manage` |
| `ADMIN` | Employee CRUD/documents/exit, attendance & leave management, operational settings & employee reports | Payroll runs/finalization/payments/advances, `users:manage`, `audit:read`, `backup:export` |
| `HR_MANAGER` | Employee onboarding/profile/documents/exit, attendance & shift marking, leave policy/approvals, employee reports | Restricted from viewing/revising salaries, payroll runs, payments, advances & payroll reports |
| `ACCOUNTS_MANAGER` | Salary package revisions, payroll runs/calculations/finalization, bonuses/deductions, salary payments, advances & payroll reports | Blocked from editing attendance registers, bulk marking, regularizations & leave approvals |
| `EMPLOYEE` | Self check-in/out (web & QR), own calendar/attendance, regularizations, leave apply/cancel, own salary history, own PDF payslips & notifications | All management endpoints, other employees' data, `/admin*` routes |

- `OWNER` can assign roles and grant/revoke individual capabilities via `/admin/users` (`GET/POST /api/v1/users`, `PATCH /api/v1/users/[id]`), incrementing `User.sessionVersion` to immediately invalidate stale tokens.

---

## 4. Hardening Controls Implemented

1. **Authentication & Sessions:** `scrypt` per-user salted password hashing; HMAC-SHA256 signed HTTP-only `SameSite=Lax` cookies (`__Host-ap_session` in production); automatic revocation on password reset, deactivation, exit separation, or role change. Demo mode strictly impossible when `NODE_ENV=production`, `VERCEL_ENV=production`, or `APP_ENV=production`.
2. **Request Validation & Upload Security:** Strict Zod validation on every API route; `validateSafeUpload` ([src/shared/security/file-upload.ts](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/src/shared/security/file-upload.ts)) rejects SVGs, HTML, executables, extension/MIME mismatches, verifies PNG/JPEG/WEBP/PDF magic bytes, and records SHA-256 digests.
3. **Rate Limiting:** Sliding-window rate limiter ([src/infrastructure/security/rate-limiter.ts](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/src/infrastructure/security/rate-limiter.ts)) enforced on `POST /api/v1/auth/login`, `POST /api/v1/auth/password-reset/request`, `POST /api/v1/auth/invites/accept`, `PATCH /api/v1/company/settings`, `POST /api/v1/employees/[id]/documents`, and `GET /api/v1/reports/[reportType]/export`, returning HTTP `429` + `Retry-After`.
4. **Security & Cache Headers:** `next.config.ts` and `src/middleware.ts` enforce CSP (`unsafe-eval` permitted in dev only, locked in production), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, production `Strict-Transport-Security`, and `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0` + `Vary: Cookie` on API and portal routes.
5. **Safe Error Handling & Redaction:** Stack traces and internal objects are never returned to clients; `redactSensitiveData` scrubs passwords, tokens, hashes, bank accounts, IFSC, and tax profiles from API responses, server error logs, and audit log snapshots.
6. **UI Boundaries & PWA:** Root, admin, and employee Next.js error boundaries + loading skeletons (`src/app/error.tsx`, `src/app/global-error.tsx`, `(portal)/admin/error.tsx`, `(portal)/employee/error.tsx`), plus Bhawani Auto Parts PWA manifest (`src/app/manifest.ts`).

---

## 5. Verification Results Summary

| Check | Command | Latest Outcome | Scope |
| --- | --- | --- | --- |
| Offline Prisma Schema | `npm run prisma:validate` | Passed (`Exit 0`) | `prisma/schema.prisma` valid offline |
| TypeScript Strict Check | `npm run typecheck` | Passed (`Exit 0`) | 0 errors across `src/` and `tests/` (`strict` + `noUncheckedIndexedAccess`) |
| ESLint & Boundaries | `npm run lint` | Passed (`Exit 0`) | 0 errors, 0 warnings across codebase |
| Vitest Unit + Integration + UI | `npm test` | Passed (`14/14` files, `52/52` tests) | Unit domain/hardening, offline schema/SQL, Phases 2–9 integration & RBAC/security API suites |
| Playwright Browser E2E | `npm run test:e2e` | Passed (`5/5` tests on MS Edge) | Landing/theme, `OWNER` (`/admin`, `/admin/users`, `/admin/audit-logs`), `HR_MANAGER`, `ACCOUNTS_MANAGER`, `EMPLOYEE` isolation |
| Production Next.js Build | `npm run build` | Passed (`Exit 0`, `50/50` routes) | Full production bundle compiled & optimized cleanly |

---

## 6. Remaining Tasks for Phase 10 (Supabase PostgreSQL & Vercel Integration)

1. Provision production Supabase PostgreSQL project and configure `DATABASE_URL` (pooled PgBouncer) + `DIRECT_DATABASE_URL` (migrations) in Vercel Project Environment Variables.
2. Execute `npx prisma migrate deploy` and apply `prisma/sql/rls_policies.sql` (`prevent_activity_log_mutation()` + `uq_payroll_runs_active_period_single_org`) against Supabase PostgreSQL.
3. Implement Prisma repository classes in `src/infrastructure/persistence/prisma/` implementing the existing `@modules/*/repository/*.repository.ts` interfaces (`UnitOfWork` using `prisma.$transaction`).
4. Replace `MockAuthService` with production `AuthService` (verified session lookup backed by PostgreSQL `User` & `UserSession` tables) and connect `ADAPTER_MODE=prisma` with `DISABLE_MOCK_AUTH=true`.
5. Configure production transactional email provider (SMTP / Resend / SES) implementing `EmailProviderPort`, move `EmployeeDocument` / `logoUrl` binary objects to private Supabase Storage / S3 signed URLs, and optionally swap `SlidingWindowRateLimiter` behind Redis/Upstash for multi-instance serverless consistency.
6. Set required production secrets (`SESSION_SIGNING_SECRET`, QR signing key) on Vercel and enable automated daily Supabase backups + PITR as documented in **[docs/10-backup-archival-and-restore.md](file:///c:/Users/vansh/Desktop/Bhawani-Auto-PArts/docs/10-backup-archival-and-restore.md)**.
