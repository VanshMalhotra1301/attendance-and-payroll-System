# 01 — Product Requirements Baseline & Scope

## 1. Context & Baseline Approach

No pre-existing Product Requirements Document (PRD) was present in the repository at the start of Phase 0. To establish a rigorous foundation for the **Employee Attendance & Payroll SaaS** architecture, this document formalizes the complete functional and non-functional product baseline, separating **core platform invariants** from **tenant-configurable policies** so customer-specific rules (e.g., regional statutory payroll deductions, shift patterns, or pilot retail/auto-parts/SMB workflows) are handled through configuration rather than code forks.

---

## 2. Target Personas & System Roles

| Role | Scope | Primary Responsibilities |
| :--- | :--- | :--- |
| **Super Admin** (`SUPER_ADMIN`) | Platform-wide (Cross-tenant control plane only) | Provision and onboard tenant companies, manage subscription tiers/plans and status (`TRIAL`, `ACTIVE`, `SUSPENDED`), issue initial Company Admin invitations, monitor platform health and usage metrics, view platform audit logs, initiate time-bounded audited support sessions. |
| **Company Admin** (`COMPANY_ADMIN`) | Single active company (`companyId`) | Configure company profile, branches, departments, designations, shifts, holiday calendars, leave policies, and salary templates; onboard/manage employees; review and approve attendance regularizations and leave requests; run, review, approve, and finalize monthly payroll; generate/publish payslips; inspect company audit logs and exports. |
| **Employee** (`EMPLOYEE`) | Self-service within single active company | View personal profile, assigned shift, holiday calendar, and leave balances; record daily attendance (check-in, breaks, check-out); submit attendance regularization/correction requests; submit and cancel leave requests; view and download finalized payslips. |

---

## 3. Functional Requirements Baseline

### 3.1 Platform & Tenant Onboarding (`platform`, `company`)
- **FR-001 Company Provisioning:** Super Admin can create a company tenant with legal name, slug, primary IANA timezone, default ISO-4217 currency, fiscal/payroll cycle anchor day, and subscription plan.
- **FR-002 Tenant Lifecycle Control:** Super Admin can activate, suspend, or archive a company. Suspended companies immediately block interactive logins and state-changing APIs for all company members while preserving data for audit and reactivation.
- **FR-003 Company Structure Setup:** Company Admin can manage Branches/Locations (with branch-level timezone override if multi-region), Departments, Designations, Work Shifts (start time, end time, break duration, grace minutes, half-day threshold, overtime threshold, working days bitmap/list), and Holiday Calendars.
- **FR-004 Multi-Tenant Isolation:** No company user can ever read, list, infer, or modify data belonging to another company.

### 3.2 Identity, Authentication & Access (`identity`)
- **FR-010 Invite-Based Activation:** Company Admins and Employees join via cryptographically signed, expiring single-use invite links (no open anonymous tenant join).
- **FR-011 Multi-Company Membership Support:** A single user email (`User`) may hold `CompanyMembership` records across multiple companies (e.g., an external payroll consultant or multi-entity owner), but every authenticated session is strictly pinned to **one** `activeCompanyId` at a time via an explicit workspace switch flow.
- **FR-012 Session & Credential Lifecycle:** Users authenticate via email + password (or future SSO extension), manage password resets via expiring single-use tokens, and have active sessions invalidated upon suspension, termination, or password change.

### 3.3 Employee Lifecycle & Compensation (`employee`, `payroll`)
- **FR-020 Employee Directory & Profile:** Company Admin creates employee records with unique company-scoped `employeeCode`, work email, employment type (`FULL_TIME`, `PART_TIME`, `CONTRACT`), date of joining, branch, department, designation, assigned shift, and optional reporting manager (`managerId`).
- **FR-021 Employee Status Transitions:** Supports `INVITED` -> `ACTIVE` -> `ON_LEAVE` / `SUSPENDED` -> `TERMINATED`, with termination date tracking and automatic session revocation.
- **FR-022 Compensation Packaging:** Company Admin defines reusable `SalaryComponent` items (`EARNING`, `DEDUCTION`, `EMPLOYER_CONTRIBUTION`) with calculation rules (`FIXED`, `PERCENT_OF_BASIC`, `PERCENT_OF_GROSS`, `ATTENDANCE_PRORATED`), groups them into `SalaryStructureTemplate` presets, and assigns versioned effective-dated `EmployeeSalaryPackage` assignments to employees.

### 3.4 Time & Attendance Management (`attendance`)
- **FR-030 Daily Punch Recording:** Employees can check in, start/end breaks (optional per policy), and check out. **Server UTC timestamp** is authoritative; client device time is never trusted for payroll timing. Optional capture of source (`WEB`, `MOBILE_WEB`, `ADMIN_ENTRY`) and metadata (IP, optional geo-coordinates if branch policy enables).
- **FR-031 Automated Attendance Evaluation:** Domain engine evaluates punches against the employee's assigned `WorkShift` + `Company`/`Branch` timezone + `HolidayCalendar` + approved `LeaveRequest` to classify each day as `PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `ON_LEAVE`, `HOLIDAY`, `WEEKLY_OFF`, or `MISSED_PUNCH`, computing worked minutes, late minutes, and eligible overtime minutes.
- **FR-032 Attendance Regularization:** Employees can request corrections for missed punches, late arrivals, or discrepancies with justification notes. Company Admin approves (updating the record with audit attribution) or rejects. Regularization is **blocked** once the covering payroll period is `FINALIZED` or `PAID`.
- **FR-033 Admin Attendance Override & Reconciliation:** Company Admin can record/adjust attendance directly (with mandatory reason and audit log) and run/schedule daily reconciliation to mark unexcused no-shows as `ABSENT`.

### 3.5 Leave & Holiday Management (`leave`)
- **FR-040 Leave Policies & Types:** Company Admin configures leave types (e.g., Earned/Annual, Casual, Sick, Unpaid/LOP) with annual/monthly allocation quotas, paid vs unpaid flag, carry-forward cap, and negative-balance rules.
- **FR-041 Balance Tracking:** System tracks `allocatedDays`, `carriedForwardDays`, `usedDays`, `pendingDays`, and computed `availableDays` per employee, leave type, and leave year.
- **FR-042 Leave Workflow:** Employees submit date-range leave requests (full day or half day). System calculates working leave days excluding company holidays and shift weekly offs, reserves `pendingDays`, prevents overlapping requests, and notifies Company Admin. Approval converts `pendingDays` -> `usedDays` and syncs daily attendance status (`ON_LEAVE`); rejection or cancellation restores `pendingDays`. Modifications inside a `FINALIZED` payroll period are blocked.

### 3.6 Payroll Processing & Payslips (`payroll`)
- **FR-050 Payroll Cycle & Run Creation:** Company Admin initiates a `PayrollRun` for a specific payroll period (`year`, `month`, start/end dates). Only one active (non-voided) run can exist per company per period.
- **FR-051 Attendance-Linked Calculation Engine:** Calculates per employee:
  - Calendar days, scheduled working days, paid days, holidays/weekly offs, paid leave days, Loss-of-Pay (LOP) days, half-days, and approved overtime hours.
  - Prorated earnings based on paid days / scheduled days (configurable proration basis: `CALENDAR_DAYS` vs `WORKING_DAYS`).
  - Configured deductions (tax/statutory placeholders via policy strategy, LOP deductions, ad-hoc bonuses/deductions).
  - Net payable in integer minor currency units with deterministic banker's/half-up rounding rules.
- **FR-052 Payroll State Machine & Locking:** Enforces strict lifecycle: `DRAFT` -> `CALCULATED` -> `UNDER_REVIEW` -> `APPROVED` -> `FINALIZED` -> `PAID` (plus `VOIDED` for pre-finalization cancellation or controlled post-finalization reversal). Once `FINALIZED`, attendance and leave records for that period become **locked** against retroactive modification.
- **FR-053 Immutable Payslips:** Finalization generates immutable `Payslip` snapshots (storing complete breakdown JSON + employee/company metadata snapshot at the moment of finalization) so future salary revisions or company name changes never mutate historical payslips. Employees can view and export/print/download PDF payslips.

### 3.7 Auditability, Reporting & Notifications (`audit`, `notification`)
- **FR-060 Comprehensive Audit Trail:** Every security-sensitive and financially impactful action (login, role change, tenant suspension, employee salary update, attendance override/regularization, leave decision, payroll state transition) creates an append-only `AuditLog` entry with actor, role, tenant, entity, before/after diff summary, timestamp, and request correlation ID.
- **FR-061 Operational Reports & Exports:** Company Admin can view and export (CSV with formula-injection neutralization) monthly attendance registers, leave utilization summaries, and payroll summaries.
- **FR-062 Notifications:** In-app notification inbox + transactional email abstraction (invite, password reset, regularization decision, leave decision, payslip published).

---

## 4. Non-Functional Requirements (NFRs)

| Category | Target Requirement |
| :--- | :--- |
| **Tenant Isolation** | Zero cross-tenant leakage. Enforced at Session -> Application Context -> Repository -> PostgreSQL RLS (Phase 4+). |
| **Financial Accuracy** | Zero floating-point rounding drift. Integer minor units across Domain, Repository, API DTOs, and UI formatting. |
| **Auditability** | Immutable append-only audit logs and immutable payslip snapshots post-finalization. |
| **Performance (Latency)** | Interactive CRUD and attendance punch APIs p95 < 250ms (warm serverless); payroll run calculation <= 5s for 500 employees (chunked/async architecture ready for larger tenants). |
| **Timezone Correctness** | Multi-timezone safe: UTC instants + IANA timezone calendar evaluation for shifts, midnight punches, and holidays. |
| **Availability & Statelessness** | 100% stateless request handlers compatible with Vercel Serverless / Fluid Compute; no reliance on local filesystem or sticky in-memory state in production mode. |
| **Early-Phase Portability** | Phases 1–3 must execute all UI, domain, and API verification tests using in-memory repository adapters without requiring Supabase, DB credentials, or a running Postgres instance. |

---

## 5. Configurable Policy Abstractions & Assumptions

To avoid hardcoding country-specific or industry-specific assumptions, the domain isolates variable rules behind explicit policy interfaces and company settings:

1. **Statutory Compliance Strategy:** Payroll deductions (e.g., India PF/ESI/PT/TDS vs US FICA vs flat/custom deductions) are modeled via configurable `SalaryComponent` formulas and an extensible `StatutoryCalculator` port rather than hardcoded tax tables in Phase 0.
2. **Proration Basis:** Configurable per company (`CALENDAR_DAYS`, `FIXED_30_DAYS`, or `SCHEDULED_WORKING_DAYS`). Default baseline: `CALENDAR_DAYS`.
3. **Biometric / Kiosk Hardware:** Out of scope for Phase 1 web/mobile punch; modeled cleanly via an extensible `AttendancePunch.source` (`KIOSK_IMPORT`, `API_WEBHOOK`) for future integration.
4. **Manager Approval Tier:** Phase 1 assigns approval authority to `COMPANY_ADMIN`. Because `Employee.managerId` is modeled in the core entity schema and authorization policies use capability checks (`attendance:approve`), delegating direct-report approvals to a Manager capability in Phase 2+ requires zero schema or API path rewrite.
5. **Payment Disbursement Execution:** Payroll marks runs as `PAID` with payment batch references/UTR tracking; automated bank payout rails (ACH/NEFT/Stripe Treasury) are intentionally excluded from core SaaS scope and represented as a future webhook/export integration.
