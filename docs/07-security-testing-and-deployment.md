# 07 — Security, Testing & Deployment Strategy

## 1. Security Threat Model (STRIDE) & Controls

| Threat | Vector in Attendance & Payroll SaaS | Architectural Control |
| :--- | :--- | :--- |
| **Spoofing** | Forged login, stolen invite link, device clock spoofing for early punch-in | `scrypt` password hashing; SHA-256 hashed single-use tokens; `HttpOnly` signed session cookie backed by revocable `UserSession`; **server UTC clock only** for `AttendancePunch`. |
| **Tampering** | Employee altering attendance after payroll runs; payroll amount tampering | `PayrollPeriodLockPort` blocks attendance/leave edits once payroll is `FINALIZED`; immutable `Payslip` snapshots; `PayrollRun` state machine + optimistic locking `version`. |
| **Repudiation** | Admin denying salary modification or attendance override | Mandatory append-only `AuditLog` capturing `actorUserId`, `actorRole`, `beforeJson`, `afterJson`, `requestId`, and timestamp inside the same `UnitOfWork`. |
| **Information Disclosure** | Cross-tenant IDOR (`GET /employees/other-company-id`), PII in logs, CSV formula injection | 5-layer isolation (`TenantContext` + Repository `companyId` scoping + Phase 4 PG RLS); PII redaction in JSON logger (`password`, `bankAccount`, `token` stripped); CSV cells starting with `=`, `+`, `-`, `@` prefixed with `'`. |
| **Denial of Service** | Brute-force login, huge payroll re-calculation loops, oversized pagination | Rate limiting port on `/auth/login` and `/auth/password-reset`; hard cap `pageSize <= 100`; chunked payroll calculation ready for large rosters. |
| **Elevation of Privilege** | `EMPLOYEE` hitting `COMPANY_ADMIN` route or `COMPANY_ADMIN` hitting `/platform/*` | Type-level split (`TenantContext` vs `PlatformContext`); centralized `authorize(ctx, capability, resource)` enforcement in every Application Use Case. |

### 1.1 HTTP Security Headers & Early-Phase Secret Hygiene
- **Security Headers (`next.config.ts`):** Strict `Content-Security-Policy`, `Strict-Transport-Security` (`max-age=63072000; includeSubDomains`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Early-Phase Credential Guardrail (Strict):** Phases 0–3 MUST NOT contain Supabase client keys, database connection strings, `.env` credentials, or active DB connectors. Automated CI scripts scan commits for secret patterns and disallow `@supabase/*` or live `PrismaClient` instantiation until Phase 4.

---

## 2. Comprehensive Testing Strategy

### 2.1 Test Pyramid & Tooling

```mermaid
flowchart TB
    E2E["E2E Tests (Playwright) — Critical User & Admin Flows"]
    API["API + RBAC + Cross-Tenant Isolation Integration Tests (Vitest)"]
    CONTRACT["Shared Repository Contract Parity Tests (InMemory & Phase 4 Prisma)"]
    UNIT["Pure Domain Unit Tests (Vitest — Calculators, State Machines, Timezones)"]

    UNIT --> CONTRACT --> API --> E2E
```

### 2.2 Detailed Verification Layers

1. **Domain Unit Tests (`Vitest`, 95%+ coverage target on `domain/`):**
   - Attendance evaluator: normal check-in/out, grace-period boundary, half-day threshold, overnight shift checkout belonging to previous calendar date, holidays & weekly offs.
   - Leave calculator: holiday/weekly-off exclusion, half-day arithmetic, negative balance rejection, overlap detection.
   - Payroll calculator: integer minor-unit proration, rounding drift verification (zero floats), mid-month termination proration, LOP deduction, net-pay floor protection (`netPay >= 0`), `FINALIZED` lock invariants.
2. **Repository Contract Parity Tests (`Vitest`):**
   - A single shared contract test suite (`repository-contract.spec.ts`) executes against `InMemory*Repository` in Phases 1–3 and against `Prisma*Repository` (with ephemeral test Postgres) in Phase 4+.
   - Guarantees identical uniqueness error mapping, pagination sorting, optimistic locking `version` conflicts, and atomic `UnitOfWork` rollback semantics.
3. **Mandatory Cross-Tenant Isolation & RBAC Test Matrix (`Vitest`):**
   - Every endpoint test seeds Company A (`comp_a`) and Company B (`comp_b`).
   - Asserts `comp_a` Admin/Employee receives `404` or `403` (never data) when targeting any `comp_b` entity ID.
   - Asserts every endpoint across `Unauthenticated`, `EMPLOYEE`, `COMPANY_ADMIN`, and `SUPER_ADMIN` actors against the Permission Matrix in [03-multi-tenancy-and-rbac.md](./03-multi-tenancy-and-rbac.md).
4. **Frontend Component & E2E Tests (`Testing Library` + `Playwright`):**
   - Critical E2E journeys in mock/in-memory mode (Phases 2–3) and Postgres mode (Phase 4+):
     - Super Admin provisions company -> Admin accepts invite -> creates shift & employee -> Employee punches in/out -> submits regularization -> Admin approves -> Admin calculates & finalizes payroll -> Employee views immutable payslip.

### 2.3 CI Pipeline Gates
1. `typecheck`: `tsc --noEmit` (strict mode).
2. `lint & boundaries`: ESLint + architectural layer import boundary checks.
3. `early-phase-guard`: Verify no `.env` DB secrets or prohibited DB/Supabase connections in Phases 0–3.
4. `unit & contract tests`: Domain + InMemory repository contract + RBAC/Isolation integration tests.
5. `build`: `next build` verification.
6. `e2e`: Playwright suite on built Next.js server.

---

## 3. Deployment & Infrastructure Strategy (Vercel + PostgreSQL Target)

### 3.1 Environment Progression

| Environment | Persistence Adapter (`ADAPTER_MODE`) | Purpose | DB Credentials Required? |
| :--- | :--- | :--- | :---: |
| **`local-mock` (Phases 1–3)** | `memory` (`InMemory*Repository` + seeded demo data) | Rapid UI, domain, API & E2E iteration | **No** |
| **`ci-verify` (Phases 1–3)** | `memory` | Automated PR gates (typecheck, boundaries, unit, API, E2E) | **No** |
| **`preview` (Phase 4+)** | `prisma` (ephemeral/staging PostgreSQL) | PR review & integration validation | Yes (Phase 4+ only) |
| **`staging` / `production` (Phase 4+)** | `prisma` (Managed PostgreSQL + RLS + pooling) | Live multi-tenant SaaS operations | Yes (Phase 4+ only) |

### 3.2 Vercel Serverless Execution Architecture
1. **Runtime Selection:**
   - Edge Middleware (`src/middleware.ts`) handles fast cookie presence & HMAC JWS signature check only.
   - All `/api/v1/*` routes and Server Components explicitly target **Node.js runtime** (`nodejs` / Vercel Fluid Compute) for `crypto.scrypt`, PDF generation, and future Prisma compatibility.
2. **Stateless Execution:**
   - Production mode must never store sessions or uploaded files in local container memory/disk. All sessions persist via `SessionRepository` and payslip artifacts generate dynamically from frozen `Payslip.snapshotJson` (or upload to object storage in later scale phases).
3. **Database Connection Pooling (Phase 4+ Readiness):**
   - Serverless functions scale horizontally; direct unpooled connections exhaust PostgreSQL `max_connections`.
   - In Phase 4+, Prisma connects through a managed pooler (PgBouncer / Prisma Accelerate / managed transaction pooler) with conservative per-instance `connection_limit`, and `PrismaUnitOfWork` uses transaction-local `SET LOCAL` (`set_config(..., true)`) for RLS safety under pooled connections.
4. **Scheduled Background Jobs (`Vercel Cron`):**
   - `vercel.json` defines scheduled cron triggers hitting internal authenticated endpoints (`/api/v1/internal/cron/attendance-reconcile`) secured by `Authorization: Bearer <CRON_SECRET>`.
   - Iterates active companies in bounded batches, remaining idempotent so retries never create duplicate absences or notifications.
5. **Large-Tenant Payroll Scaling Path:**
   - Synchronous calculation handles up to ~500 employees comfortably within Vercel's standard serverless request timeout.
   - For tenants > 500 employees, `PayrollRun` transitions via `CALCULATING` state processed in idempotent chunks (or via background queue worker like QStash / Vercel Workflow) polled by the UI without blocking HTTP requests.
6. **Observability:**
   - Structured JSON logs (`timestamp`, `level`, `requestId`, `companyId`, `actorRole`, `durationMs`, `route`, `errorCode`) emitted to stdout for Vercel Log Drains / OpenTelemetry ingestion, with strict automatic scrubbing of sensitive keys.
