# 06 — API Contracts & Module Boundaries

## 1. REST API Standards (`/api/v1`)

1. **Base Prefix & Format:** All HTTP endpoints live under `/api/v1/*` and accept/return `application/json; charset=utf-8` (except printable/PDF payslip download and CSV export endpoints).
2. **Correlation ID:** Every request generates or propagates `X-Request-Id`, returned in response headers and error payloads.
3. **Strict Tenant Derivation:** No tenant endpoint accepts `companyId` in the body or query string to select a tenant. Active tenant scope derives exclusively from the authenticated `UserSession` (`TenantContext`).
4. **Pagination Convention:** List endpoints accept `?page=1&pageSize=25&sortBy=createdAt&sortOrder=desc` (capped at `pageSize <= 100`) and return pagination metadata.
5. **Idempotency:** State-critical mutations (`POST /attendance/punch`, `POST /payroll/runs`, `POST /payroll/runs/:id/calculate`, `POST /payroll/runs/:id/finalize`) support `Idempotency-Key` header (retrying with identical key + payload returns cached result; different payload returns `409 IDEMPOTENCY_CONFLICT`).

### 1.1 Standard Response Envelopes

```json
// Success Envelope
{
  "data": { "id": "0194..." },
  "meta": {
    "requestId": "req_8f2a9c",
    "pagination": {
      "page": 1,
      "pageSize": 25,
      "totalItems": 142,
      "totalPages": 6
    }
  }
}

// Error Envelope
{
  "error": {
    "code": "PAYROLL_PERIOD_LOCKED",
    "message": "Cannot approve attendance regularization inside a finalized payroll period (2026-11).",
    "details": [
      { "field": "attendanceDate", "issue": "Date falls within finalized payroll run pr_0194..." }
    ],
    "requestId": "req_8f2a9c"
  }
}
```

### 1.2 Canonical Error Codes & HTTP Mapping

| Code | HTTP Status | Meaning |
| :--- | :---: | :--- |
| `UNAUTHORIZED` | `401` | Missing, expired, or revoked session cookie |
| `FORBIDDEN` | `403` | Authenticated actor lacks required role or ownership |
| `TENANT_SUSPENDED` | `403` | Active company is suspended or archived |
| `NOT_FOUND` | `404` | Resource missing or outside caller's tenant (`companyId`) |
| `VALIDATION_ERROR` | `422` | Zod payload/query validation failure |
| `BUSINESS_RULE_VIOLATION` | `422` | Domain invariant violation (e.g., zero working days in leave range) |
| `CONFLICT` | `409` | Duplicate unique key (`employeeCode`, active `PayrollRun` for period) |
| `CONCURRENT_MODIFICATION` | `409` | Optimistic lock `version` mismatch |
| `PAYROLL_PERIOD_LOCKED` | `409` | Mutation blocked because payroll period is `FINALIZED` or `PAID` |
| `INSUFFICIENT_LEAVE_BALANCE` | `409` | Requested paid leave exceeds available balance |
| `IDEMPOTENCY_CONFLICT` | `409` | Reused `Idempotency-Key` with mismatched payload |
| `RATE_LIMITED` | `429` | Brute-force / burst limit exceeded |
| `INTERNAL_ERROR` | `500` | Unhandled server error (scrubbed message, logged with `requestId`) |

---

## 2. Complete API Endpoint Catalog

### 2.1 Auth & Session (`/api/v1/auth`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `POST /api/v1/auth/login` | Public | Email + password login; sets `HttpOnly` session cookie |
| `POST /api/v1/auth/logout` | Authenticated | Revokes current `UserSession` and clears cookie |
| `GET /api/v1/auth/me` | Authenticated | Returns actor identity, `activeCompany`, available `memberships`, capabilities |
| `POST /api/v1/auth/switch-company` | Authenticated | Rotates session to another active `CompanyMembership` |
| `POST /api/v1/auth/invites/accept` | Public (Token) | Validates `InviteToken`, sets password, activates membership/employee |
| `POST /api/v1/auth/password-reset/request` | Public | Queues password reset token (constant-time response to prevent user enumeration) |
| `POST /api/v1/auth/password-reset/confirm` | Public (Token) | Sets new password and revokes all active user sessions |

### 2.2 Platform Control Plane (`/api/v1/platform`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `GET /api/v1/platform/companies` | `SUPER_ADMIN` | List/search tenant companies with plan & status filters |
| `POST /api/v1/platform/companies` | `SUPER_ADMIN` | Provision company + invite initial `COMPANY_ADMIN` |
| `PATCH /api/v1/platform/companies/:id` | `SUPER_ADMIN` | Update plan tier, employee quota, or status (`ACTIVE`/`SUSPENDED`) |
| `GET /api/v1/platform/metrics` | `SUPER_ADMIN` | Aggregate platform usage telemetry (counts only, no PII) |
| `GET /api/v1/platform/audit-logs` | `SUPER_ADMIN` | Query platform-scope audit trail |
| `POST /api/v1/platform/support-sessions` | `SUPER_ADMIN` | Start time-boxed audited support session for a tenant |

### 2.3 Company Structure (`/api/v1/company`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `GET /api/v1/company/profile` | `COMPANY_ADMIN`, `EMPLOYEE` | Read active company settings (timezone, currency, cycle) |
| `PATCH /api/v1/company/profile` | `COMPANY_ADMIN` | Update legal info, timezone, proration basis, cycle anchor |
| `GET / POST /api/v1/company/branches` | Read: All / Write: Admin | List or create branches |
| `PATCH /api/v1/company/branches/:id` | `COMPANY_ADMIN` | Update/deactivate branch |
| `GET / POST /api/v1/company/departments` | Read: All / Write: Admin | List or create departments |
| `GET / POST /api/v1/company/designations` | Read: All / Write: Admin | List or create designations |
| `GET / POST /api/v1/company/shifts` | Read: All / Write: Admin | List or create `WorkShift` rules |
| `PATCH /api/v1/company/shifts/:id` | `COMPANY_ADMIN` | Update shift rules (applies to future evaluations) |
| `GET / POST /api/v1/company/holidays` | Read: All / Write: Admin | List or create holiday calendar & holiday dates |

### 2.4 Employees & Compensation (`/api/v1/employees`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `GET /api/v1/employees` | `COMPANY_ADMIN` | Search/filter employee roster |
| `POST /api/v1/employees` | `COMPANY_ADMIN` | Create employee, seed leave balances, optionally send invite |
| `GET /api/v1/employees/:id` | `COMPANY_ADMIN` or Own | Fetch employee profile (`EMPLOYEE` allowed only for own `employeeId`) |
| `PATCH /api/v1/employees/:id` | `COMPANY_ADMIN` | Update job/shift/branch/manager details |
| `POST /api/v1/employees/:id/invite` | `COMPANY_ADMIN` | Issue or resend onboarding invite link |
| `POST /api/v1/employees/:id/terminate` | `COMPANY_ADMIN` | Execute separation workflow & revoke company sessions |
| `GET /api/v1/employees/:id/salary-package` | `COMPANY_ADMIN` or Own | View active & historical salary packages |
| `PUT /api/v1/employees/:id/salary-package` | `COMPANY_ADMIN` | Assign new effective-dated salary package |

### 2.5 Attendance (`/api/v1/attendance`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `POST /api/v1/attendance/punch` | `EMPLOYEE`, `COMPANY_ADMIN` (own) | Record `CHECK_IN`, `BREAK_START`, `BREAK_END`, `CHECK_OUT` |
| `GET /api/v1/attendance/records` | Admin (All) / Employee (Own) | Query daily attendance records by date range & filters |
| `PATCH /api/v1/attendance/records/:id` | `COMPANY_ADMIN` | Direct admin override with mandatory reason (blocked if locked) |
| `POST /api/v1/attendance/reconcile` | `COMPANY_ADMIN` | Run EOD absence/holiday reconciliation for a date range |
| `GET /api/v1/attendance/regularizations` | Admin (All) / Employee (Own) | List regularization requests |
| `POST /api/v1/attendance/regularizations` | `EMPLOYEE`, `COMPANY_ADMIN` (own) | Submit attendance correction request |
| `POST /api/v1/attendance/regularizations/:id/decision` | `COMPANY_ADMIN` | Approve or reject regularization request |

### 2.6 Leave Management (`/api/v1/leaves`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `GET / POST /api/v1/leaves/types` | Read: All / Write: Admin | List or configure leave types & quotas |
| `GET /api/v1/leaves/balances` | Admin (All) / Employee (Own) | Fetch employee leave balances for year |
| `POST /api/v1/leaves/balances/adjust` | `COMPANY_ADMIN` | Manual leave balance adjustment with reason |
| `GET / POST /api/v1/leaves/requests` | Admin (All) / Employee (Create/Own) | List or apply for leave |
| `POST /api/v1/leaves/requests/:id/decision` | `COMPANY_ADMIN` | Approve or reject leave request |
| `POST /api/v1/leaves/requests/:id/cancel` | Admin or Request Owner | Cancel pending/unlocked approved leave |

### 2.7 Payroll & Payslips (`/api/v1/payroll`)
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `GET / POST /api/v1/payroll/components` | `COMPANY_ADMIN` | List or create `SalaryComponent` definitions |
| `GET / POST /api/v1/payroll/templates` | `COMPANY_ADMIN` | List or create `SalaryStructureTemplate` presets |
| `GET / POST /api/v1/payroll/runs` | `COMPANY_ADMIN` | List or initiate `PayrollRun` for `(year, month)` |
| `GET /api/v1/payroll/runs/:id` | `COMPANY_ADMIN` | Inspect run header, status, and paginated `PayrollEntry` rows |
| `POST /api/v1/payroll/runs/:id/calculate` | `COMPANY_ADMIN` | Execute/recalculate gross-to-net engine for run |
| `PATCH /api/v1/payroll/runs/:id/entries/:entryId` | `COMPANY_ADMIN` | Add ad-hoc bonus/deduction adjustment prior to finalization |
| `POST /api/v1/payroll/runs/:id/submit-review` | `COMPANY_ADMIN` | Transition `CALCULATED` -> `UNDER_REVIEW` |
| `POST /api/v1/payroll/runs/:id/approve` | `COMPANY_ADMIN` | Transition `UNDER_REVIEW` -> `APPROVED` |
| `POST /api/v1/payroll/runs/:id/finalize` | `COMPANY_ADMIN` | Transition `APPROVED` -> `FINALIZED`, lock period & mint payslips |
| `POST /api/v1/payroll/runs/:id/mark-paid` | `COMPANY_ADMIN` | Transition `FINALIZED` -> `PAID` with payment reference |
| `POST /api/v1/payroll/runs/:id/void` | `COMPANY_ADMIN` | Void unfinalized run (`VOIDED`) with reason |
| `GET /api/v1/payroll/payslips` | Admin (All) / Employee (Own) | List finalized payslips |
| `GET /api/v1/payroll/payslips/:id` | Admin (All) / Employee (Own) | Fetch immutable payslip JSON breakdown |
| `GET /api/v1/payroll/payslips/:id/pdf` | Admin (All) / Employee (Own) | Download rendered PDF payslip |
| `GET /api/v1/payroll/runs/:id/export` | `COMPANY_ADMIN` | Download CSV payroll register (formula-safe) |

### 2.8 Audit, Notifications & Operations
| Method & Path | Role / Access | Description |
| :--- | :--- | :--- |
| `GET /api/v1/audit-logs` | `COMPANY_ADMIN` | Search company-scoped `AuditLog` entries |
| `GET /api/v1/notifications` | Authenticated | List in-app notifications for current user |
| `POST /api/v1/notifications/:id/read` | Authenticated | Mark notification as read |
| `GET /api/v1/health` | Public (Minimal) | Liveness check (`{ status: "ok", adapterMode }`) |
| `POST /api/v1/internal/cron/attendance-reconcile` | Internal Cron Secret | Scheduled EOD reconciliation across active tenants |

---

## 3. Sample Key Request / Response Contracts

### 3.1 `POST /api/v1/attendance/punch`
```json
// Request
{
  "punchType": "CHECK_IN",
  "source": "WEB",
  "clientMetadata": {
    "latitude": 28.6139,
    "longitude": 77.2090
  }
}

// Response 201 Created
{
  "data": {
    "attendanceRecordId": "att_0194...",
    "attendanceDate": "2026-12-17",
    "status": "PRESENT",
    "firstCheckInUtc": "2026-12-17T03:45:12.400Z",
    "lastCheckOutUtc": null,
    "workedMinutes": 0,
    "lateMinutes": 0,
    "punch": {
      "id": "pch_0194...",
      "punchType": "CHECK_IN",
      "occurredAtUtc": "2026-12-17T03:45:12.400Z"
    }
  },
  "meta": { "requestId": "req_1a2b3c" }
}
```

### 3.2 `POST /api/v1/payroll/runs/:id/finalize`
```json
// Request
{
  "expectedVersion": 3,
  "acknowledgeWarnings": true
}

// Response 200 OK
{
  "data": {
    "id": "pr_0194...",
    "year": 2026,
    "month": 11,
    "status": "FINALIZED",
    "employeeCount": 42,
    "currency": "INR",
    "totalGrossMinor": 245000000,
    "totalDeductionsMinor": 28400000,
    "totalNetMinor": 216600000,
    "payslipsGenerated": 42,
    "finalizedAt": "2026-12-01T10:15:00.000Z",
    "version": 4
  },
  "meta": { "requestId": "req_9f8e7d" }
}
```

---

## 4. Internal Module Application Facades

Cross-module interactions inside the monolith happen strictly through versioned TypeScript Application Facade interfaces (never direct cross-module repository imports):

```ts
// Defined in shared/contracts or module public.ts

export interface PayrollPeriodLockPort {
  isDateLocked(ctx: TenantContext, calendarDate: LocalDate): Promise<boolean>;
  assertRangeUnlocked(ctx: TenantContext, startDate: LocalDate, endDate: LocalDate): Promise<void>;
}

export interface AttendanceQueryFacade {
  getPeriodSummaryForPayroll(
    ctx: TenantContext,
    employeeIds: readonly string[],
    startDate: LocalDate,
    endDate: LocalDate
  ): Promise<Map<string, EmployeeAttendancePeriodSummary>>;

  markLeaveDates(
    ctx: TenantContext,
    uow: UnitOfWork,
    input: { employeeId: string; leaveRequestId: string; dates: readonly LocalDate[]; halfDayPortion: HalfDayPortion }
  ): Promise<void>;
}

export interface LeaveQueryFacade {
  getPeriodSummaryForPayroll(
    ctx: TenantContext,
    employeeIds: readonly string[],
    startDate: LocalDate,
    endDate: LocalDate
  ): Promise<Map<string, EmployeeLeavePeriodSummary>>;
}

export interface AuditRecorder {
  record(ctx: TenantContext | PlatformContext, uow: UnitOfWork, event: AuditEventInput): Promise<void>;
}
```
