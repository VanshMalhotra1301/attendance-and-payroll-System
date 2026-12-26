# 03 — Multi-Tenancy, Company Isolation, Roles & Authentication

## 1. Multi-Tenant Architecture Strategy

### 1.1 Model Selection: Shared Database + Shared Schema (`companyId`) + Defense-in-Depth RLS

| Strategy | Operational Fit (Vercel + Prisma + PG) | Isolation Strength | Migration / Scaling Complexity | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Database-per-Tenant | Poor (connection pool explosion on serverless; N migration pipelines) | Physical | Very High | Rejected for SMB/SaaS core |
| Schema-per-Tenant | Moderate (Prisma natively targets 1 schema; hundreds of schemas slow `prisma migrate`) | Schema namespace | High | Rejected |
| **Shared Schema + `companyId` + PostgreSQL RLS** | **Optimal** (single pooled connection, standard Prisma migrations, zero schema fan-out) | **Logical + DB RLS** | **Low** | **Selected** |

> **Future Enterprise Escape Hatch:** Because all access passes through `TenantScopedRepository` ports and `TenantContext`, an enterprise tenant requiring physical isolation later can be routed via a connection-resolver in `infrastructure/persistence` without touching domain or frontend code.

---

## 2. Five-Layer Company Isolation Defense-in-Depth

A multi-tenant payroll platform treats **cross-tenant leakage as a P0 catastrophic failure**. Isolation is enforced at five distinct layers so a bug in any single layer cannot expose another company's data:

1. **Transport & Session Layer (Edge + HTTP Boundary):**
   - Authenticated requests resolve `activeCompanyId` exclusively from the verified server-side session (`UserSession`).
   - Client-supplied `companyId` in query params, URL slugs, headers, or request JSON bodies is **never trusted** for scoping tenant data (only `SUPER_ADMIN` endpoints under `/api/v1/platform/*` operate at platform scope).
2. **Type-Safe Context Layer (`TenantContext` vs `PlatformContext`):**
   - Application use cases require an explicit strongly-typed context object:
     ```ts
     export interface TenantContext {
       readonly kind: 'TENANT';
       readonly companyId: string;
       readonly actorUserId: string;
       readonly membershipId: string;
       readonly employeeId: string | null;
       readonly role: 'COMPANY_ADMIN' | 'EMPLOYEE';
       readonly companyTimezone: string;
       readonly companyCurrency: string;
       readonly requestId: string;
     }

     export interface PlatformContext {
       readonly kind: 'PLATFORM';
       readonly actorUserId: string;
       readonly role: 'SUPER_ADMIN';
       readonly requestId: string;
     }
     ```
   - Notice that `PlatformContext` **cannot** accidentally be passed into a tenant repository method (`TenantContext`), enforcing isolation at compile time via TypeScript!
3. **Repository Contract Layer (`TenantScopedRepository`):**
   - Every tenant-owned repository interface mandates `ctx: TenantContext` on every read and write method (`findById(ctx, id)`, `list(ctx, filter)`, `update(ctx, entity)`).
   - Unscoped methods (`findById(id)`) are prohibited on tenant-owned entities.
   - Inside `InMemory*Repository` (Phases 1–3) and `Prisma*Repository` (Phase 4+), every query unconditionally predicates on `companyId = ctx.companyId`.
4. **Relational Integrity & Composite Foreign Keys (Schema Level):**
   - Every tenant-owned table includes a non-null `company_id` column and leading composite indexes `(company_id, ...)`.
   - Cross-entity relations inside a tenant (e.g., attaching an `Employee` to a `WorkShift` or `Department`) verify tenant ownership in the application layer *and* can enforce composite foreign keys `(company_id, shift_id)` in PostgreSQL so cross-tenant foreign-key stitching is impossible even at the DB level.
5. **PostgreSQL Row-Level Security (RLS) (Phase 4+ Target):**
   - When Prisma + PostgreSQL connectivity is enabled in Phase 4, every `PrismaUnitOfWork` transaction opens with `SELECT set_config('app.current_company_id', $1, true)` (transaction-local `SET LOCAL`, safe under connection pooling!).
   - PostgreSQL RLS policies reject any row access where `company_id <> current_setting('app.current_company_id', true)::uuid` unless running under an explicitly audited platform role.

---

## 3. Roles & Identity Model

### 3.1 Identity Separation: `User` vs `CompanyMembership` vs `Employee`

To support real-world SaaS scenarios cleanly (e.g., a Super Admin with no company employee profile, a chartered accountant managing two client companies with one login, or an Employee promoted to Company Admin):

- **`User` (Global Identity):** Holds `id`, `email` (unique globally, normalized lowercase), `passwordHash`, `platformRole` (`'SUPER_ADMIN' | 'NONE'`), `status` (`ACTIVE | SUSPENDED`), `sessionVersion`.
- **`CompanyMembership` (Tenant Access Binding):** Links `(userId, companyId)` with `role` (`COMPANY_ADMIN | EMPLOYEE`), `status` (`INVITED | ACTIVE | SUSPENDED`), and optional `employeeId`.
- **`Employee` (HR & Payroll Domain Entity):** Belongs strictly to one `companyId`; holds `employeeCode`, job assignment, shift, leave balances, and salary package. A `COMPANY_ADMIN` who is an owner/HR consultant may have `employeeId = null` (admin without payroll entry) or may link to their own `Employee` record if also on payroll.

### 3.2 Role Definitions

1. **`SUPER_ADMIN` (Platform Scope):**
   - Operates `/super-admin` and `/api/v1/platform/*`.
   - Can provision companies, manage plans/quotas, suspend/reactivate companies, view platform-level audit logs and aggregate metrics (employee counts, active runs—never raw employee salaries or personal attendance unless under an audited support session).
   - **Cannot** directly punch attendance, apply for leave, or silently edit a company's payroll numbers.
2. **`COMPANY_ADMIN` (Company Scope):**
   - Operates `/admin` and `/api/v1/company/*`, `/employees/*`, `/attendance/*`, `/leaves/*`, `/payroll/*`, `/audit-logs`.
   - Full administrative authority strictly within their `activeCompanyId`.
3. **`EMPLOYEE` (Company Self-Service Scope):**
   - Operates `/employee` and self-service endpoints.
   - Restricted by ownership checks (`record.employeeId === ctx.employeeId`) and read-only access to shared company reference metadata (own shift, company holiday calendar, leave types).

### 3.3 Audited Super Admin Support Access (Break-Glass Policy)
If a `SUPER_ADMIN` needs to troubleshoot a customer issue inside a tenant workspace:
- They must initiate a time-bounded **`SupportSession`** (`POST /api/v1/platform/support-sessions`) with a mandatory `reason` and ticket reference (`TTL <= 30 minutes`, read-only by default).
- This generates dual `AuditLog` entries: one in the platform audit log and one visible to the customer's `COMPANY_ADMIN` in their company audit log, ensuring zero silent tenant intrusion.

---

## 4. Complete RBAC & Ownership Permission Matrix

Legend: **Platform** = All tenants (control-plane metadata only) | **Company** = Active `companyId` only | **Own** = `employeeId === ctx.employeeId` only | **—** = Denied (`403 Forbidden`).

| Resource / Action | Capability Key | `SUPER_ADMIN` | `COMPANY_ADMIN` | `EMPLOYEE` |
| :--- | :--- | :---: | :---: | :---: |
| **Platform & Companies** | | | | |
| Provision / Suspend / Plan-Update Company | `platform:company:manage` | Platform | — | — |
| View Platform Telemetry & Audit Logs | `platform:audit:read` | Platform | — | — |
| Initiate Audited Support Session | `platform:support:impersonate` | Platform (Audited) | — | — |
| Read / Update Active Company Settings | `company:settings:write` | — | Company | Read-Only (basic info) |
| Manage Branches, Depts, Designations, Shifts, Holidays | `company:structure:manage` | — | Company | Read-Only (holidays/own shift) |
| **Employees & Compensation** | | | | |
| Invite / Create / Edit / Terminate Employees | `employee:manage` | — | Company | — |
| View Employee Directory (non-sensitive work info) | `employee:directory:read` | — | Company | Own (or limited dir*) |
| View Sensitive Employee PII & Salary Packages | `employee:compensation:read` | — | Company | Own |
| Assign / Revise Employee Salary Package | `employee:compensation:write` | — | Company | — |
| **Attendance** | | | | |
| Punch Check-In / Break / Check-Out | `attendance:punch` | — | Own (if Employee linked) | Own |
| View Attendance Records | `attendance:read` | — | Company | Own |
| Submit Attendance Regularization Request | `attendance:regularize:create` | — | Own (if Employee linked) | Own |
| Approve / Reject Regularization / Override Attendance | `attendance:approve` | — | Company | — |
| **Leaves** | | | | |
| Manage Leave Types & Accrual/Allocation Rules | `leave:policy:manage` | — | Company | Read-Only (active types) |
| Adjust Leave Balances | `leave:balance:adjust` | — | Company | — |
| View Leave Balances & Requests | `leave:read` | — | Company | Own |
| Submit / Cancel Pending Leave Request | `leave:request:create` | — | Own (if Employee linked) | Own |
| Approve / Reject Leave Requests | `leave:approve` | — | Company | — |
| **Payroll & Payslips** | | | | |
| Manage Salary Components & Templates | `payroll:structure:manage` | — | Company | — |
| Create / Calculate / Review / Approve / Finalize / Void Run | `payroll:run:manage` | — | Company | — |
| Mark Payroll Run Paid | `payroll:run:mark_paid` | — | Company | — |
| View All Company Payslips & Payroll Register | `payroll:payslip:read_all` | — | Company | — |
| View / Download Own Finalized Payslips | `payroll:payslip:read_own` | — | Own (if Employee linked) | Own (FINALIZED/PAID only) |
| **Audit & Reports** | | | | |
| View Company Audit Logs & Export Reports | `audit:read` / `reports:export` | — | Company | — |

*\*Note on Policy Extensibility:* Authorization checks in the Application layer execute via a central `authorize(actor, capability, targetResource?)` policy engine rather than scattered `if (role === 'COMPANY_ADMIN')` checks. This enables adding sub-roles (e.g., `PAYROLL_OFFICER`, `HR_MANAGER`, or direct-report `MANAGER`) in future phases without touching endpoints.

---

## 5. Authentication & Session Architecture

### 5.1 Hybrid Signed Cookie + Revocable Server Session

```mermaid
sequenceDiagram
    actor User
    participant Browser
    participant EdgeMW as Edge Middleware
    participant AuthAPI as /api/v1/auth/login (Node.js)
    participant SessionRepo as SessionRepository (Memory -> Prisma)

    User->>Browser: Submit email + password
    Browser->>AuthAPI: POST /api/v1/auth/login
    AuthAPI->>SessionRepo: Verify User, password hash (scrypt), & active memberships
    AuthAPI->>SessionRepo: Persist UserSession (id, userId, activeCompanyId, sessionVersion, expiresAt)
    AuthAPI-->>Browser: Set-Cookie: ap_session=<JWS> (HttpOnly, Secure, SameSite=Lax)
    Browser->>EdgeMW: GET /admin/payroll (with cookie)
    EdgeMW->>EdgeMW: Verify HMAC-SHA256 JWS signature & exp (fast, zero DB)
    EdgeMW->>AuthAPI: Forward to Node.js RSC / Route Handler
    AuthAPI->>SessionRepo: Validate session not revoked, sessionVersion matches, company ACTIVE
    AuthAPI-->>Browser: 200 OK (Authorized TenantContext)
```

### 5.2 Key Authentication Decisions
1. **Cookie Configuration:**
   - Cookie name: `ap_session` (prefixed `__Host-ap_session` in production HTTPS).
   - Attributes: `HttpOnly`, `Secure` (prod), `SameSite=Lax`, `Path=/`.
   - Token format: Compact HMAC-SHA256 signed JWS containing `{ sid, sub, companyId, role, pRole, ver, iat, exp }`.
   - Signing secret stored in infrastructure config (`SESSION_SIGNING_SECRET` — dev fallback ephemeral secret allowed *only* in local mock mode; mandatory >= 256-bit secret in staging/prod).
2. **Revocable Server-Side Session (`UserSession`):**
   - Purely stateless JWTs cannot be immediately invalidated when an employee is terminated or a company is suspended.
   - Therefore, every Node.js API call and RSC request verifies `sid` against `SessionRepository` (checking `revokedAt === null`, `expiresAt > now`, `user.sessionVersion === token.ver`, and `company.status === 'ACTIVE'`).
   - Absolute session lifetime: **7 days**; sliding idle timeout: **24 hours** (configurable).
3. **Password Hashing Strategy:**
   - Use Node.js built-in **`crypto.scrypt`** (`N=16384`, `r=8`, `p=1`, 64-byte derived key, 16-byte random salt per user) wrapped behind `PasswordHasher` port in `infrastructure/security`.
   - Rationale: Zero native C++ binary ABI incompatibilities across Windows dev machines and Vercel Linux serverless runtimes, while providing memory-hard resistance verified via `crypto.timingSafeEqual`.
4. **Invite, Multi-Company Switching & Password Reset:**
   - **Invite Flow:** Generating an invite returns a raw 256-bit random token once (for email delivery or dev preview); storage retains **only `SHA-256(token)`**, role, `companyId`, `employeeId`, and `expiresAt` (48 hours). Accepting the invite consumes `usedAt` atomically inside `UnitOfWork`.
   - **Workspace Switch (`POST /api/v1/auth/switch-company`):** When a `User` belongs to >= 2 companies, login issues a `companySelectionRequired` response (or defaults to `lastActiveCompanyId`), and switching company validates active `CompanyMembership`, rotates the `UserSession` `sid` (preventing session fixation), and issues a fresh cookie pinned to the new `companyId`.
   - **Password Reset:** Single-use SHA-256-hashed token (15-minute TTL). Resetting password atomically revokes **all** existing `UserSession` rows and increments `user.sessionVersion`.
5. **CSRF & Origin Protection:**
   - `SameSite=Lax` protects cookies from cross-site form POSTs.
   - Additionally, a middleware/route guard enforces `Origin` / `Host` match and requires `Content-Type: application/json` on all mutating `/api/v1/*` requests (except file uploads if added later).
