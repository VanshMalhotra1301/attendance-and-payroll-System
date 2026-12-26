# 02 — System Architecture & Modular Monolith Design

## 1. Architectural Style: 5-Layer Modular Monolith

The system is structured as a **single deployable Next.js (Node.js) modular monolith** composed of strictly bounded business modules and five cleanly separated vertical layers. This delivers microservice-grade decoupling (clean domain boundaries, swappable persistence, independent unit testing) without distributed transactions, network serialization overhead, or multi-service operational complexity.

```mermaid
flowchart LR
    subgraph L1["1. Frontend Layer"]
        RSC["Next.js App Router (Pages / Layouts / RSC)"]
        CC["Client Components (shadcn/ui + Forms + Tables)"]
    end

    subgraph L2["2. Backend / Application Layer"]
        API["Route Handlers (/api/v1/*)"]
        UC["Use Cases (Commands & Queries)"]
        AUTHZ["TenantContext & Policy Guards"]
    end

    subgraph L3["3. Domain Layer"]
        ENT["Entities & Value Objects (Money, DateRange)"]
        SM["State Machines (PayrollRun, Leave, Regularization)"]
        CALC["Pure Domain Calculators (Attendance, LOP, Gross-to-Net)"]
    end

    subgraph L4["4. Repository Layer"]
        PORTS["Tenant-Scoped Repository Ports & UnitOfWork"]
    end

    subgraph L5["5. Infrastructure Layer"]
        MEM["In-Memory Adapters (Phases 1-3)"]
        PRISMA["Prisma / PostgreSQL Adapters (Phase 4+ Deferred)"]
        EXT["Crypto, Clock, Mailer, PDF Renderer, Logger"]
    end

    RSC -->|"Authorized Read Facades"| UC
    CC -->|"HTTP JSON /api/v1"| API
    API --> AUTHZ --> UC
    UC --> ENT
    UC --> SM
    UC --> CALC
    UC --> PORTS
    MEM -.->|"Implements"| PORTS
    PRISMA -.->|"Implements"| PORTS
    EXT -.->|"Implements App Ports"| UC
```

---

## 2. Responsibility of Each Layer

### 2.1 Frontend Layer (`src/app/**`, `src/components/**`, `src/features/**/ui/**`)
- **Responsibilities:** Routing, layouts, Server Component shells, responsive UI via Tailwind CSS + `shadcn/ui`, accessible forms (`react-hook-form` + shared Zod schemas), optimistic/loading states, formatting minor-unit currency and tenant timezone dates for display.
- **Strict Rules:**
  - Zero business rule calculations (e.g., never compute LOP, tax, or shift overtime status authoritatively in the browser—only display server-calculated DTOs or non-authoritative preview hints).
  - Never import from `domain` internals (other than shared read-only enums/types/validation schemas in `shared/contracts`), `repository`, or `infrastructure`.
  - Server Components (`RSC`) may invoke authorized **Query Facades** directly on the server for initial page hydration, passing serializable DTOs to Client Components. Client mutations go exclusively through `/api/v1/*` Route Handlers (or thin Server Actions that immediately delegate to the exact same Application Use Case).

### 2.2 Backend / Application Layer (`src/app/api/**`, `src/modules/<module>/application/**`)
- **Responsibilities:**
  - HTTP transport adapter (`/api/v1/*` Route Handlers): parse request params/JSON, verify CSRF/origin, validate via Zod, invoke `requireAuthContext()`, map domain/app errors to HTTP status codes, attach `X-Request-Id`.
  - Use Case Orchestration (Command & Query handlers): enforce RBAC/ABAC policies, wrap multi-entity mutations inside `UnitOfWork`, load domain aggregates via Repository ports, execute domain methods, emit `AuditLog` / `NotificationOutbox` events, return typed Response DTOs.
- **Strict Rules:**
  - Contains **orchestration**, never raw business math (math belongs in `domain`) and never SQL/Prisma syntax (persistence belongs in `repository`/`infrastructure`).
  - Cross-module reads or writes occur **only** via another module's exported **Application Facade** (`modules/<target>/application/public.ts`), never by importing another module's repository or internal entities.

### 2.3 Domain Layer (`src/modules/<module>/domain/**`)
- **Responsibilities:** Pure TypeScript domain models, invariants, value objects (`Money`, `LocalDate`, `TimeWindow`), state transition validators, deterministic calculators (attendance day evaluation, working-day leave counting, prorated salary and net pay calculations), domain error types, and domain events.
- **Strict Rules:**
  - **Zero framework or I/O dependencies:** No imports from `next/*`, `react`, `@prisma/client`, `node:crypto`, `fetch`, or `process.env`.
  - **100% deterministic:** Current time (`now: Date`) and IDs (`id: string`) are passed in as parameters or via pure abstractions—making every domain unit test instant and flake-free.

### 2.4 Repository Layer (`src/modules/<module>/repository/**`, `src/shared/persistence/**`)
- **Responsibilities:** Defines TypeScript persistence interfaces (Ports), query filter/pagination contracts, `UnitOfWork` transaction interface, and `TenantContext` enforcement signatures.
- **Strict Rules:**
  - Every tenant-owned repository method requires `ctx: TenantContext` as its first argument. There are **no** unscoped `findById(id)` methods on tenant entities.
  - Repository contracts speak in domain entities or persistence-neutral domain snapshots, never Prisma-generated model types (`Prisma.EmployeeGetPayload<...>` must never leak outside `infrastructure/persistence/prisma`).

### 2.5 Infrastructure Layer (`src/infrastructure/**`)
- **Responsibilities:** Concrete implementations of Repository ports and Application service ports:
  - **Composition Root (`container.ts`):** Wires concrete adapters based on runtime mode (`mock` in Phases 1–3, `prisma` in Phase 4+).
  - **Persistence Adapters:**
    - `InMemory*Repository` + `InMemoryUnitOfWork` (with deterministic seed fixtures and deep-clone isolation so tests detect accidental mutation).
    - `Prisma*Repository` + `PrismaUnitOfWork` (**designed as an interface target in Phase 0; disabled/unconnected until Phase 4**).
  - **Security & Crypto:** Password hasher (`scrypt`), HMAC/JWS session token signer, SHA-256 invite/reset token hashing, timing-safe comparison.
  - **Platform Utilities:** System clock (`SystemClock`), UUID generator, structured PII-redacting logger, CSV formula-safe exporter, Email/Notification transport (`ConsoleMailer` in dev, SMTP/Resend adapter later), Payslip PDF renderer adapter.

---

## 3. Bounded Business Modules

| Module | Owns Entities | Core Responsibility | Exports Public Facade For |
| :--- | :--- | :--- | :--- |
| `platform` | `PlatformSetting`, `SupportSession` | Super Admin tenant provisioning, plan/suspension controls, platform metrics | `company` (plan limits check), `identity` (support session validation) |
| `identity` | `User`, `UserSession`, `InviteToken`, `PasswordResetToken`, `CompanyMembership` | Authentication, password hashing, sessions, invites, workspace switching | All modules (`requireAuthContext`, session revocation on termination) |
| `company` | `Company`, `Branch`, `Department`, `Designation`, `WorkShift`, `HolidayCalendar`, `Holiday` | Tenant metadata, timezone/currency settings, org hierarchy, shifts, holidays | `employee`, `attendance`, `leave`, `payroll` (shifts, holidays, settings) |
| `employee` | `Employee`, `EmployeeSalaryPackage`, `EmployeeSalaryPackageItem` | Employee directory, lifecycle status, reporting line, assigned salary package | `attendance`, `leave`, `payroll` (active roster, shift/branch assignment, salary package snapshot) |
| `attendance` | `ShiftAssignment`, `AttendanceRecord`, `AttendancePunch`, `AttendanceRegularizationRequest` | Daily punches, shift evaluation, overtime/late computation, regularizations | `payroll` (period attendance summary), `leave` (attendance sync on leave approval) |
| `leave` | `LeaveType`, `LeaveBalance`, `LeaveRequest` | Leave quotas, accruals, leave applications, overlap checks, balance ledger | `attendance` (approved leave dates), `payroll` (paid vs LOP leave days) |
| `payroll` | `SalaryComponent`, `SalaryStructureTemplate`, `PayrollRun`, `PayrollEntry`, `PayrollEntryLineItem`, `Payslip` | Pay components, payroll state machine, gross-to-net engine, period locking, payslips | `attendance` & `leave` (`isPeriodLocked(ctx, date)` check before retroactive edits!) |
| `audit` | `AuditLog` | Append-only compliance & security audit ledger | All modules (`AuditRecorder` port) |
| `notification` | `NotificationOutbox` | In-app notifications & async transactional email dispatch | `identity`, `attendance`, `leave`, `payroll` |

---

## 4. Module & Directory Layout

```text
src/
├── app/                                # Next.js App Router (Frontend Routes + API Route Handlers)
│   ├── (public)/                       # Login, Accept Invite, Reset Password
│   ├── (platform)/super-admin/         # Super Admin Console UI
│   ├── (tenant)/                       # Authenticated Company Workspace UI
│   │   ├── admin/                      # Company Admin pages (Employees, Shifts, Leaves, Payroll, Settings)
│   │   └── employee/                   # Employee self-service (Dashboard, Attendance, Leaves, Payslips)
│   └── api/v1/                         # HTTP Route Handlers delegating to module use cases
│       ├── auth/
│       ├── platform/
│       ├── company/
│       ├── employees/
│       ├── attendance/
│       ├── leaves/
│       ├── payroll/
│       └── audit-logs/
├── components/                         # Shared shadcn/ui primitives & layout shells
│   ├── ui/                             # Button, Dialog, DataTable, Badge, Toast, etc.
│   └── layout/                         # Sidebar, Topbar, WorkspaceSwitcher, RoleGuard
├── features/                           # Frontend feature slices (hooks, view-models, feature components)
│   ├── auth/
│   ├── platform/
│   ├── company/
│   ├── employees/
│   ├── attendance/
│   ├── leave/
│   └── payroll/
├── modules/                            # Backend + Domain + Repository Ports per Bounded Context
│   ├── platform/
│   ├── identity/
│   ├── company/
│   ├── employee/
│   ├── attendance/
│   ├── leave/
│   ├── payroll/
│   ├── audit/
│   └── notification/
│       └── (each module contains:)
│           ├── domain/                 # Entities, Value Objects, Policies, Calculators, Errors
│           ├── repository/             # Repository Interfaces & Query Types
│           └── application/            # Use Cases, Policies/RBAC checks, DTOs, public.ts Facade
├── shared/
│   ├── kernel/                         # Money, LocalDate, Result/Errors, TenantContext, ActorContext
│   ├── contracts/                      # Shared Zod schemas & API DTO contracts (safe for Frontend + Backend)
│   └── persistence/                    # UnitOfWork, Pagination, Base TenantScopedRepository interfaces
└── infrastructure/                     # Concrete Implementations & Composition Root
    ├── config/                         # Feature flags & runtime mode (ADAPTER_MODE=memory|prisma)
    ├── security/                       # Scrypt hasher, HMAC/JWS session signer, CSRF verifier
    ├── logging/                        # Structured JSON logger with PII scrubber
    ├── notifications/                  # In-memory / Console / Email provider adapters
    ├── pdf/                            # Payslip HTML/PDF renderer port & adapter
    ├── persistence/
    │   ├── memory/                     # In-Memory store + repositories (Phases 1–3)
    │   └── prisma/                     # Placeholder / Phase 4+ Prisma adapters (NOT connected early)
    └── container.ts                    # Dependency wiring factory
```

---

## 5. Dependency Matrix & Automated Boundary Enforcement

| Source Layer / Module | May Import From | Forbidden Imports |
| :--- | :--- | :--- |
| `shared/kernel` | Nothing (pure TS standard library only) | Everything else |
| `shared/contracts` | `zod`, `shared/kernel` (types only) | `modules/*`, `infrastructure/*`, `app/*` |
| `modules/*/domain` | `shared/kernel`, own `domain` | `next/*`, `react`, `@prisma/client`, `application`, `repository`, `infrastructure`, other modules' internals |
| `modules/*/repository` | `shared/kernel`, `shared/persistence`, own `domain` | `application`, `infrastructure`, `next/*`, `@prisma/client` |
| `modules/*/application` | `shared/kernel`, `shared/contracts`, `shared/persistence`, own `domain` & `repository`, other modules' `application/public.ts` | `infrastructure/*` (except via injected interfaces), `app/*`, other modules' `domain`/`repository` |
| `infrastructure/*` | `shared/*`, `modules/*/domain`, `modules/*/repository`, `modules/*/application` ports, Node/Prisma/external SDKs | `app/*`, `features/*`, `components/*` |
| `features/*` & `app/(pages)` | `react`, `next/*`, `components/*`, `shared/contracts`, authorized server query facades (in RSC only) | `modules/*/domain`, `modules/*/repository`, `infrastructure/*` |

**Enforcement Tooling (to be configured in Phase 1):**
- TypeScript `tsconfig.json` strict path aliases (`@modules/*`, `@shared/*`, `@infra/*`, `@features/*`).
- ESLint `eslint-plugin-boundaries` + `no-restricted-imports` rules failing CI immediately if a Frontend file imports `infrastructure` or if a `domain` file imports `next` or `@prisma/client`.

---

## 6. Cross-Module Communication & Period-Locking Rule

To avoid circular dependencies between `attendance`, `leave`, and `payroll`:

1. **Directed Acyclic Graph (DAG) of Module Dependencies:**
   - `audit` & `notification` <- depended on by everyone (via injected `AuditRecorder` & `NotificationPublisher` ports).
   - `company` <- depended on by `employee`, `attendance`, `leave`, `payroll`.
   - `employee` <- depended on by `attendance`, `leave`, `payroll`.
   - `payroll` exposes a lightweight **`PayrollLockQueryPort`** (`isDateInFinalizedPayroll(ctx, companyId, date): Promise<boolean>`).
   - `attendance` and `leave` depend on `PayrollLockQueryPort` (interface in `shared/persistence` or `payroll/application/public.ts`) rather than importing `payroll` internals directly.
   - `payroll` calculation orchestrator reads `AttendanceQueryFacade` and `LeaveQueryFacade` and `EmployeeQueryFacade` to assemble immutable calculation inputs!
   - Wait — notice how `payroll` reading `attendance`/`leave` while `attendance`/`leave` check `PayrollLockQueryPort` could create a module cycle if not inverted!
   - **Solution (Dependency Inversion):** Define `PayrollPeriodLockPort` inside `shared/contracts` or `attendance`/`leave` application ports, implemented by `payroll`'s `PayrollPeriodLockService` and wired in `infrastructure/container.ts`. Result: **Zero circular module imports!**

```mermaid
flowchart TD
    COM["company"] --> EMP["employee"]
    EMP --> ATT["attendance"]
    EMP --> LEV["leave"]
    ATT --> PAY["payroll"]
    LEV --> PAY
    EMP --> PAY
    LOCKPORT["PayrollPeriodLockPort (Interface)"] -.->|"Implemented by"| PAY
    ATT -->|"Checks lock via port"| LOCKPORT
    LEV -->|"Checks lock via port"| LOCKPORT
```

---

## 7. Next.js App Router Rendering & Runtime Boundaries

1. **Edge Runtime (`src/middleware.ts`) vs Node.js Runtime:**
   - **Edge Middleware** handles *only* lightweight cookie presence + cryptographic JWS signature/expiry verification to redirect unauthenticated browser requests away from protected `/admin`, `/employee`, and `/super-admin` routes and reject missing tokens on `/api/v1/*`.
   - **Node.js Runtime (`export const runtime = 'nodejs'`)** executes all `/api/v1/*` Route Handlers and RSC Server Components because session revocation lookups, `scrypt` password hashing, PDF rendering, and future Prisma database calls require Node.js APIs.
2. **Server Components (RSC) vs Route Handlers:**
   - **Reads for Page Hydration:** RSC pages call typed Application Query Facades using `getServerSessionContext()` (never bypassing RBAC or `TenantContext`) so initial page loads render fast with zero client waterfall.
   - **Mutations & Interactive Fetching:** Client Components submit mutations (`POST`, `PATCH`, `DELETE`) to `/api/v1/*` REST endpoints using JSON + Zod validation. (This creates a single, testable, versioned API contract reusable by future mobile apps, webhooks, or automated tests.)
3. **Database Deferral in Phases 1–3:**
   - `infrastructure/container.ts` defaults to `ADAPTER_MODE="memory"` in Phases 1–3.
   - No `PrismaClient` instantiation, no `DATABASE_URL` reads, and no Supabase SDK imports exist in Phases 1–3.
