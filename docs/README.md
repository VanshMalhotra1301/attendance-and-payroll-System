# Technical Architecture Documentation — Employee Attendance & Payroll SaaS

**Phase:** Phase 0 — Architecture & Design Specification  
**Target Stack:** React, Next.js (App Router), TypeScript, Node.js, Tailwind CSS, shadcn/ui, Prisma, PostgreSQL  
**Deployment Target:** Vercel  
**Architectural Style:** Multi-Tenant Modular Monolith (5-Layer Clean Separation)

---

## 1. Purpose & Phase 0 Guardrails

This `/docs` directory is the canonical source of truth for the **Employee Attendance & Payroll SaaS** platform before any feature implementation begins.

### Strict Early-Phase Constraints

> [!IMPORTANT]
> Throughout Phase 0 and early implementation phases (Phases 1–3):
> - **Do NOT connect Supabase** or provision external database services.
> - **Do NOT configure database credentials** (`.env`, connection strings, API keys, service role secrets).
> - **Do NOT implement actual live database connectivity** or run live schema migrations.
> - All persistence contracts are defined via **Repository interfaces** backed by **in-memory / deterministic fixture adapters** during early phases, preserving 100% behavioral parity with the target Prisma + PostgreSQL adapters introduced in Phase 4.

---

## 2. Document Index

| Document | Scope | Primary Audience |
| :--- | :--- | :--- |
| [01-product-requirements-baseline.md](./01-product-requirements-baseline.md) | Complete product scope, personas, functional & non-functional requirements, configurable policy assumptions | Product, Architects, Engineers, QA |
| [02-system-architecture-and-modules.md](./02-system-architecture-and-modules.md) | Modular monolith design, 5-layer boundaries (Frontend, Backend, Domain, Repository, Infrastructure), directory layout, Next.js App Router rules | Full-Stack & Backend Engineers |
| [03-multi-tenancy-and-rbac.md](./03-multi-tenancy-and-rbac.md) | Multi-tenant shared-schema isolation, `TenantContext` enforcement, PostgreSQL RLS strategy, RBAC matrix (`SUPER_ADMIN`, `COMPANY_ADMIN`, `EMPLOYEE`), authentication & session lifecycle | Security, Backend & Frontend Engineers |
| [04-business-workflows.md](./04-business-workflows.md) | End-to-end operational workflows, state machines, sequence diagrams, concurrency/idempotency & edge-case invariants | Domain, Backend & QA Engineers |
| [05-database-schema-and-erd.md](./05-database-schema-and-erd.md) | Logical data model, Mermaid ERDs, full entity & column catalog, composite keys, indexing, monetary/time precision, deferred Prisma connectivity design | Data, Backend & Infrastructure Engineers |
| [06-api-contracts.md](./06-api-contracts.md) | REST API conventions (`/api/v1`), error envelope, pagination/idempotency, complete endpoint catalog, key request/response schemas, internal module facades | Frontend, Backend & Integration Engineers |
| [07-security-testing-and-deployment.md](./07-security-testing-and-deployment.md) | STRIDE threat model, defense-in-depth security controls, test pyramid, cross-tenant isolation test contracts, CI/CD, Vercel serverless & PostgreSQL deployment strategy | DevSecOps, QA & Platform Engineers |
| [08-adrs-risks-and-roadmap.md](./08-adrs-risks-and-roadmap.md) | Architecture Decision Records (ADRs), risk register with mitigations, phased implementation sequence (Phase 0 to Phase 5) | Tech Leads, Stakeholders, Engineers |

---

## 3. Architectural North Star Summary

```mermaid
flowchart TB
    subgraph Client["Client Browser (React + Tailwind + shadcn/ui)"]
        UI["App Router Pages & Client Components"]
    end

    subgraph Edge["Vercel Edge Boundary"]
        MW["Edge Middleware (Session Cookie Signature & Route Guard)"]
    end

    subgraph Monolith["Next.js Modular Monolith (Node.js Runtime)"]
        direction TB
        FE["Frontend Layer (RSC + UI Feature Modules)"]
        BE["Backend / Application Layer (/api/v1 + Use Cases + RBAC + TenantContext)"]
        DOM["Domain Layer (Pure TS Entities, Calculators, State Machines)"]
        REPO["Repository Layer (Tenant-Scoped Ports + UnitOfWork)"]
        INFRA["Infrastructure Layer (Auth Crypto, Clock, Mailer, PDF, In-Memory / Prisma Adapters)"]

        FE -->|"DTOs / App Queries"| BE
        BE -->|"Orchestrates"| DOM
        BE -->|"Persists via Ports"| REPO
        INFRA -.->|"Implements Ports"| REPO
    end

    subgraph DeferredDB["Target Persistence (Phase 4+ — Deferred in Early Phases)"]
        PG[("PostgreSQL + RLS (via Prisma Adapter)")]
    end

    UI --> MW --> FE
    UI -->|"/api/v1/*"| MW --> BE
    INFRA -.->|"Deferred until Phase 4"| PG
```

---

## 4. Cross-Document Conventions

1. **System Roles:** `SUPER_ADMIN` (platform-wide), `COMPANY_ADMIN` (single active tenant), `EMPLOYEE` (self-service within single active tenant).
2. **Bounded Modules:** `platform`, `identity`, `company`, `employee`, `attendance`, `leave`, `payroll`, `audit`, `notification`.
3. **Identifiers:** UUID v4/v7 strings (`id: string`), generated at application/infrastructure boundary to remain database-agnostic across in-memory and Prisma adapters.
4. **Monetary Precision:** All currency values are stored and calculated strictly as **integer minor units** (e.g., paise for `INR`, cents for `USD`) paired with an ISO-4217 currency code. Floating-point arithmetic is prohibited in financial code.
5. **Time & Dates:** Instant events (punches, approvals, audit timestamps) use UTC (`ISO-8601` / `timestamptz`). Business calendar dates (`attendanceDate`, `leaveDate`, `holidayDate`, `payrollPeriod`) are stored as timezone-neutral calendar dates (`YYYY-MM-DD`) evaluated against the company or branch IANA timezone (e.g., `Asia/Kolkata`).
6. **Multi-Tenancy Key:** Every tenant-owned record carries a non-null `companyId`. Client-supplied `companyId` values in payloads or query strings are never trusted for tenant scoping; the server derives `companyId` exclusively from the validated server-side session (`TenantContext`).
