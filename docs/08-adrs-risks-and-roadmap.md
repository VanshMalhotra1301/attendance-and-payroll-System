# 08 — Architecture Decision Records, Risk Register & Implementation Sequence

## 1. Architecture Decision Records (ADRs)

### ADR-001: 5-Layer Modular Monolith over Microservices
- **Status:** Accepted
- **Context:** The platform combines tightly coupled transactional invariants (e.g., finalizing payroll must atomically lock attendance and leave mutations) and targets rapid delivery on Vercel with a lean engineering team.
- **Decision:** Build a single Next.js App Router modular monolith partitioned into 9 bounded modules (`platform`, `identity`, `company`, `employee`, `attendance`, `leave`, `payroll`, `audit`, `notification`) and 5 vertical layers (`frontend`, `backend/application`, `domain`, `repository`, `infrastructure`), enforced by ESLint boundary rules.
- **Consequences:** Single atomic `UnitOfWork` transactions across modules; zero network/serialization hops inside workflows; clean extraction path if payroll calculation or PDF rendering later needs an isolated worker service.

### ADR-002: Shared Schema (`companyId`) + PostgreSQL RLS over Schema/DB-per-Tenant
- **Status:** Accepted
- **Context:** SaaS onboarding must be instant and cost-effective on Vercel Serverless + PostgreSQL + Prisma.
- **Decision:** Store all tenants in a shared PostgreSQL schema with mandatory non-null `companyId` on every tenant entity, enforced at compile time via `TenantContext`, at the repository contract layer, and at PostgreSQL via Row-Level Security (`SET LOCAL app.current_company_id`) starting in Phase 4.
- **Consequences:** Simple Prisma migrations and optimal connection pooling; requires strict adherence to `TenantScopedRepository` contracts and mandatory cross-tenant isolation tests in CI.

### ADR-003: Repository Ports + In-Memory Adapters for Early Phases (Deferred DB Connectivity)
- **Status:** Accepted (Mandatory Early-Phase Constraint)
- **Context:** Database credentials, Supabase integrations, and live DB connectivity are strictly prohibited during early development phases.
- **Decision:** All application use cases interact solely with repository interfaces (`modules/*/repository`). Phases 1–3 wire `InMemory*Repository` adapters in `infrastructure/container.ts`. Phase 4 introduces `Prisma*Repository` behind the identical interfaces, validated by a shared Contract Parity Test Suite.
- **Consequences:** Zero DB setup friction or accidental credential exposure in Phases 0–3; frontend, domain calculators, RBAC, and E2E flows are fully testable immediately. Trade-off: `InMemory*Repository` must faithfully mimic uniqueness constraints, optimistic locking `version`, and transaction rollback semantics.

### ADR-004: Hybrid Signed Cookie + Server-Revocable `UserSession` + Node `crypto.scrypt`
- **Status:** Accepted
- **Context:** Terminated employees or suspended companies must lose access immediately, which pure stateless JWTs cannot guarantee, while Vercel Edge/Serverless runtimes punish native C++ dependencies (`argon2` ABI mismatches).
- **Decision:** Issue `HttpOnly`, `Secure`, `SameSite=Lax` HMAC-SHA256 JWS cookies checked lightly at Edge Middleware and validated against `SessionRepository` in Node.js routes. Hash passwords via built-in Node `crypto.scrypt` (`timingSafeEqual`).
- **Consequences:** Instant session revocation on employee offboarding or tenant suspension; zero external auth vendor dependency (no Supabase Auth); zero native binary build issues on Vercel.

### ADR-005: Separated `User`, `CompanyMembership`, and `Employee` Entities
- **Status:** Accepted
- **Context:** Super Admins have no employee record, and multi-company owners/accountants may manage multiple companies under one email address.
- **Decision:** Separate global `User` credentials from tenant-scoped `CompanyMembership` (`role`, `status`, optional `employeeId`) and `Employee` HR records. Pin every active session to one `activeCompanyId` with an explicit workspace-switch endpoint.
- **Consequences:** Clean multi-company login UX without duplicating passwords or mixing tenant contexts.

### ADR-006: Integer Minor Units, Basis Points & Half-Day Units for Calculations
- **Status:** Accepted
- **Context:** IEEE-754 floating-point arithmetic (`0.1 + 0.2 !== 0.3`) causes cent/paisa drift and audit discrepancies in payroll registers.
- **Decision:** Store and compute all money in integer minor units (`BigInt`/`Int`), percentage rules in integer basis points (`10000 = 100%`), and leave/attendance day counts in integer half-day units (`2 = 1.0 day`).
- **Consequences:** 100% deterministic financial totals across Domain, Repository, API, and UI.

### ADR-007: Immutable `Payslip` JSON Snapshots & `PayrollPeriodLockPort`
- **Status:** Accepted
- **Context:** Changing an employee's department, salary package, or historical attendance after payroll finalization would corrupt historical payslips and accounting records.
- **Decision:** Finalizing a `PayrollRun` freezes per-employee earnings/deductions/metadata into immutable `Payslip.snapshotJson` records and activates `PayrollPeriodLockPort` for `[periodStart, periodEnd]`.
- **Consequences:** Historical payslips remain legally auditable forever; post-finalization mistakes require explicit off-cycle adjustments or audited void/reversal flows rather than silent edits.

### ADR-008: REST `/api/v1` Route Handlers for Mutations + RSC Authorized Queries
- **Status:** Accepted
- **Context:** Pure Server Actions obscure HTTP status codes/idempotency headers needed for robust API testing and future mobile/integration clients.
- **Decision:** Expose explicit versioned `/api/v1/*` Route Handlers for all mutations and client queries, while allowing Server Components to call the exact same Application Query Facades directly on the server for fast initial page hydration.
- **Consequences:** Single source of validation and RBAC enforcement; clean OpenAPI/Postman/Vitest testability.

---

## 2. Risk Register & Mitigations

| ID | Risk | Likelihood | Impact | Mitigation Strategy |
| :--- | :--- | :---: | :---: | :--- |
| **R-01** | **Cross-tenant data leakage** via missing `companyId` filter in a query | Medium | Critical | Type-level separation (`TenantContext` vs `PlatformContext`), mandatory `ctx` on all repository ports, automated Cross-Tenant Isolation CI test suite across every endpoint, plus PostgreSQL RLS (`SET LOCAL`) in Phase 4. |
| **R-02** | **In-memory vs Prisma behavioral divergence** when switching adapters in Phase 4 | Medium | High | Write a single shared Repository Contract Parity Test Suite (`unit/contracts`) covering uniqueness errors, optimistic `version` conflicts, rollback, and sorting; run against `InMemory` in Phases 1–3 and `Prisma` in Phase 4. |
| **R-03** | **Timezone / overnight shift boundary bugs** misattributing check-outs or holidays | High | High | Store instants in UTC, dates as timezone-neutral `DATE`, evaluate shift windows in `Branch`/`Company` IANA timezone, and explicitly attach overnight `CHECK_OUT` events to the preceding `attendanceDate` via pure domain tests. |
| **R-04** | **Retroactive attendance/leave edits corrupting finalized payroll** | Medium | Critical | Enforce `PayrollPeriodLockPort` in `attendance` and `leave` use cases inside `UnitOfWork` before saving regularizations, overrides, or leave approvals/cancellations. |
| **R-05** | **Vercel serverless timeout on large payroll runs** (>500–1000 employees) | Medium | Medium | Optimize batch reads (1 query per run per module via `getPeriodSummaryForPayroll`), set `maxDuration` appropriately, and prepare `CALCULATING` chunked/queued execution path if tenant roster exceeds synchronous budget. |
| **R-06** | **Connection exhaustion on Vercel + PostgreSQL** in Phase 4+ | High | High | Use transaction-mode connection pooling (PgBouncer / managed pooler) with conservative per-instance limits and `SET LOCAL` inside transactions rather than session-level `SET`. |
| **R-07** | **Double punch or double payroll finalization** on flaky client network | Medium | High | Enforce `Idempotency-Key` headers on punch & payroll transitions, partial unique index on active `(companyId, year, month)` runs, and `version` optimistic locking. |
| **R-08** | **Premature DB/Supabase credential coupling** violating Phase 0–3 policy | Low | High | Keep `ADAPTER_MODE=memory` default, enforce ESLint boundary rules + CI check banning `@supabase/*` and live DB connection strings during Phases 0–3. |

---

## 3. Phased Implementation Sequence

```mermaid
flowchart LR
    P0["Phase 0: Architecture & Docs (Current)"] --> P1["Phase 1: Monolith Shell, Auth, Platform & UI Kit (In-Memory)"]
    P1 --> P2["Phase 2: Org, Employees, Attendance & Leaves (In-Memory)"]
    P2 --> P3["Phase 3: Compensation, Payroll Engine & Payslips (In-Memory)"]
    P3 --> P4["Phase 4: Prisma Schema, PostgreSQL & RLS Activation"]
    P4 --> P5["Phase 5: Hardening, Scale Verification & Vercel Launch"]
```

### Phase 0 — Technical Architecture & Specification *(Current Phase — Complete)*
- **Deliverables:** Complete `/docs` blueprint (`01` through `08`), domain invariants, schema target, API contracts, security/testing/deployment strategy.
- **Exit Criteria:** Stakeholder review of architecture & confirmation of open product policy defaults.

### Phase 1 — Foundation, Auth, Platform Control Plane & UI Shell *(No DB / No Supabase)*
- **Scope:**
  - Initialize Next.js App Router + TypeScript strict + Tailwind CSS + `shadcn/ui` + ESLint layer boundary enforcement + Vitest + Playwright.
  - Implement `shared/kernel` (`Money`, `LocalDate`, `TenantContext`, `PlatformContext`, `Result`/Errors), `shared/contracts` (Zod envelopes), and `infrastructure/container.ts` in `ADAPTER_MODE=memory`.
  - Implement `identity`, `platform`, and `audit` modules (`InMemory*Repository`), `scrypt` password hashing, JWS cookie sessions, Edge middleware, Super Admin console (provision/suspend companies), Login / Invite Accept / Switch Company UI.
- **Verification Gate:** Unit tests, In-Memory contract tests, RBAC + Cross-Tenant Isolation tests for `identity` & `platform`, CI passing with zero DB secrets.

### Phase 2 — Company Structure, Employee Lifecycle, Attendance & Leaves *(No DB / No Supabase)*
- **Scope:**
  - Implement `company` (branches, departments, designations, shifts, holiday calendars) and `employee` (directory, onboarding/invite, status lifecycle).
  - Implement `attendance` (punch-in/out/breaks, shift & overnight evaluator, EOD reconciliation logic, regularization requests) and `leave` (types, optimistic balance ledger, working-day calculation, approval/cancellation syncing attendance).
  - Build Company Admin & Employee self-service App Router portals using `shadcn/ui`.
- **Verification Gate:** Extensive domain timezone/shift/leave edge-case unit tests + RBAC/Isolation API tests + Playwright attendance & leave E2E journeys.

### Phase 3 — Compensation, Payroll Engine & Immutable Payslips *(No DB / No Supabase)*
- **Scope:**
  - Implement `SalaryComponent`, `SalaryStructureTemplate`, `EmployeeSalaryPackage` (effective-dated).
  - Implement `payroll` domain calculator (integer minor units, proration, LOP, overtime, deductions, net pay), `PayrollRun` state machine, `PayrollPeriodLockPort` enforcement blocking retroactive attendance/leave edits, immutable `Payslip` snapshots, HTML/PDF payslip viewer & formula-safe CSV export.
- **Verification Gate:** Golden-dataset mathematical payroll tests, concurrency/idempotency tests, end-to-end Playwright payroll run -> finalization -> employee payslip flow.

### Phase 4 — PostgreSQL + Prisma Persistence & RLS Activation *(First DB Connectivity Phase)*
- **Scope:**
  - Translate `05-database-schema-and-erd.md` into `prisma/schema.prisma` and initial migrations.
  - Implement `Prisma*Repository` & `PrismaUnitOfWork` (with transaction-local `SET LOCAL app.current_company_id` + PostgreSQL RLS policies).
  - Execute the **entire existing Repository Contract Parity Suite, Cross-Tenant Isolation Suite, and E2E Suite** against a test PostgreSQL instance with `ADAPTER_MODE=prisma`.
- **Verification Gate:** 100% parity pass between `memory` and `prisma` adapters + RLS verification tests confirming DB rejects queries without valid `app.current_company_id`.

### Phase 5 — Security Hardening, Performance & Vercel Production Readiness
- **Scope:**
  - Configure Vercel Cron (`/api/v1/internal/cron/attendance-reconcile`), pooled DB configuration, CSP/security headers audit, structured log scrubbing verification, and benchmark 500+ employee payroll runs.
  - Production deployment checklist, backup/restore drill, and pilot tenant onboarding.

---

## 4. Open Product Decisions to Confirm Before Implementation

1. **Regional Statutory Payroll Defaults:** Confirm primary target geography (e.g., India PF/ESI/PT/TDS vs generic configurable components) before Phase 3 so `StatutoryCalculator` default presets match pilot customer expectations.
2. **Leave Accrual Cadence:** Confirm whether annual quotas credit upfront on Jan 1 / Apr 1 or accrue monthly (`1/12` per completed month).
3. **Punch Geo-Fencing / IP Rules:** Confirm whether Branch GPS radius or office IP allowlist should warn-only or hard-block employee punches in Phase 2.
4. **Manager Self-Approval Delegation:** Confirm whether Phase 2 requires direct reporting managers (`Employee.managerId`) to approve team leaves/regularizations or whether `COMPANY_ADMIN` handles all approvals initially.
