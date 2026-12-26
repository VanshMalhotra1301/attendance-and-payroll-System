# 04 — Complete Business Workflows & Domain Invariants

## 1. Workflow 1: Platform & Company Onboarding

### Sequence & Business Rules
1. `SUPER_ADMIN` creates a `Company` via `POST /api/v1/platform/companies` (specifying legal name, slug, IANA timezone e.g. `Asia/Kolkata`, ISO currency e.g. `INR`, subscription plan, initial status `ACTIVE`, and initial Company Admin email).
2. Inside one `UnitOfWork`, the system:
   - Creates the `Company` record and default baseline configuration (e.g., default proration basis `CALENDAR_DAYS`).
   - Creates or links the `User` record for the Company Admin email and creates an `INVITED` `CompanyMembership` (`role: COMPANY_ADMIN`).
   - Generates a 48-hour SHA-256-hashed `InviteToken` and queues a `NotificationOutbox` invite dispatch.
   - Writes a `PLATFORM` `AuditLog` (`COMPANY_CREATED`).
3. The Company Admin opens the invite link, sets password (hashed via `scrypt`), activating `CompanyMembership.status = ACTIVE` and authenticating into their pinned `activeCompanyId`.
4. Company Admin completes initial setup: creates `Branch`es, `Department`s, `Designation`s, `WorkShift`s (marking one default shift), `HolidayCalendar` + `Holiday`s, `LeaveType`s, and `SalaryComponent`s.

---

## 2. Workflow 2: Employee Onboarding & Compensation Setup

```mermaid
stateDiagram-v2
    [*] --> INVITED: Admin creates employee + sends invite
    INVITED --> ACTIVE: Employee accepts invite token
    ACTIVE --> ON_LEAVE: Long-term leave flag (optional)
    ON_LEAVE --> ACTIVE: Returns to active duty
    ACTIVE --> SUSPENDED: Admin suspends access
    SUSPENDED --> ACTIVE: Admin reactivates
    INVITED --> TERMINATED: Cancelled before joining
    ACTIVE --> TERMINATED: Separation / Offboarding
    SUSPENDED --> TERMINATED: Separation / Offboarding
```

### Invariants
- `employeeCode` is unique per company (`(companyId, employeeCode)`).
- Every active `Employee` has an assigned `WorkShift` (explicit `ShiftAssignment` or company default) and a `Branch` (determining local timezone for attendance).
- When `Employee` is created, initial `LeaveBalance` rows are seeded for active `LeaveType`s for the current leave year (prorated by joining date if policy specifies).
- Compensation is stored as **effective-dated** `EmployeeSalaryPackage` versions (`effectiveFrom`, `effectiveTo`). Overlapping effective ranges for the same employee are rejected.

---

## 3. Workflow 3: Daily Attendance Punch, Shift Evaluation & Reconciliation

```mermaid
sequenceDiagram
    actor Emp as Employee
    participant API as Attendance API
    participant Lock as PayrollLockPort
    participant Dom as AttendanceEvaluator
    participant Repo as AttendanceRepo

    Emp->>API: POST /api/v1/attendance/punch (type=CHECK_IN, Idempotency-Key)
    API->>API: Capture authoritative Server UTC timestamp
    API->>Repo: Resolve Employee, Branch Timezone, Active ShiftAssignment
    API->>Lock: Ensure computed attendanceDate is NOT in FINALIZED payroll
    API->>Repo: Load/Create AttendanceRecord + Append AttendancePunch
    API->>Dom: Evaluate status (check grace period, half-day, worked minutes)
    Dom-->>API: Updated AttendanceRecord state
    API->>Repo: Save atomically + AuditLog
    API-->>Emp: 201 Created (AttendanceRecord DTO)
```

### Shift & Overnight Boundary Rules
- **Authoritative Time:** Only the server UTC clock (`clock.now()`) sets `AttendancePunch.occurredAtUtc`. Client clocks are ignored.
- **Timezone & Overnight Shift Resolution:**
  - Convert `occurredAtUtc` to the `Branch` timezone (falling back to `Company.timezone`).
  - If the employee's `WorkShift` crosses midnight (e.g., `22:00` to `06:00`), a `CHECK_OUT` between `00:00` and `shiftEnd + checkoutBuffer` attaches to the **previous calendar day's** open `AttendanceRecord` rather than creating an orphan record on the next day.
- **Attendance Status Evaluation (`AttendanceEvaluator`):**
  - If `CHECK_IN` exists without `CHECK_OUT` past shift reconciliation cutoff -> `MISSED_PUNCH`.
  - If total worked minutes (excluding break minutes) < `halfDayThresholdMinutes` -> `HALF_DAY` (unless overridden or marked absent).
  - If `firstCheckIn > shiftStart + graceMinutes` -> `LATE` (counts as present for pay unless late-to-half-day company policy applies).
  - Otherwise -> `PRESENT`.
  - Overtime minutes = `max(0, workedMinutes - overtimeThresholdMinutes)` (subject to `shift.overtimeEligible`).
- **End-of-Day Reconciliation Job (Vercel Cron / Admin Trigger):**
  - Runs after shift end + buffer in tenant timezone.
  - For each `ACTIVE` employee with no punch on a working day:
    - If date is a `Holiday` -> `HOLIDAY`
    - Else if shift marks date as weekly off -> `WEEKLY_OFF`
    - Else if `APPROVED` `LeaveRequest` covers date -> `ON_LEAVE`
    - Else -> `ABSENT` (eligible for LOP in payroll unless regularized).

---

## 4. Workflow 4: Attendance Regularization (Correction)

```mermaid
stateDiagram-v2
    [*] --> PENDING: Employee submits correction request
    PENDING --> APPROVED: Company Admin approves (updates AttendanceRecord)
    PENDING --> REJECTED: Company Admin rejects (reason required)
    PENDING --> CANCELLED: Employee withdraws while pending
```

### Invariants & Edge Cases
- **Payroll Lock Guard:** Submission, approval, and rejection are **all blocked (`409 PAYROLL_PERIOD_LOCKED`)** if the target `attendanceDate` falls inside a `FINALIZED` or `PAID` `PayrollRun`.
- **Duplicate Guard:** Only one `PENDING` regularization request can exist per `(employeeId, attendanceDate)`.
- **Auditability:** Original punch timestamps remain immutable inside `AttendancePunch`; regularization updates `AttendanceRecord.effectiveCheckInAt`, `effectiveCheckOutAt`, `status`, `isRegularized = true`, and `regularizationRequestId` with full before/after `AuditLog`.

---

## 5. Workflow 5: Leave Request & Balance Management

```mermaid
stateDiagram-v2
    [*] --> PENDING: Employee submits leave (reserves pendingDays)
    PENDING --> APPROVED: Admin approves (pendingDays -> usedDays, syncs attendance)
    PENDING --> REJECTED: Admin rejects (restores pendingDays)
    PENDING --> CANCELLED: Employee cancels (restores pendingDays)
    APPROVED --> CANCELLED: Admin/Employee cancels future or unlocked leave (restores usedDays)
```

### Workflow Steps & Domain Rules
1. **Working Days Calculation:** Given `[startDate, endDate]` and `halfDayOption` (`NONE`, `FIRST_HALF`, `SECOND_HALF`), the domain counts actual working days excluding `HolidayCalendar` dates and `WorkShift` weekly offs. Submitting a leave purely over holidays/weekends is rejected (`422 NO_WORKING_DAYS_IN_RANGE`).
2. **Overlap Protection:** Rejects requests overlapping an existing `PENDING` or `APPROVED` `LeaveRequest` (unless non-overlapping half-days on the same date).
3. **Optimistic Balance Locking:** `LeaveBalance` uses a `version` integer. Submitting a request atomically increments `pendingDays` (`available = allocated + carriedForward - used - pending >= requestedDays`, unless `LeaveType.allowNegative` or `isPaid === false` LOP leave).
4. **Payroll Lock Enforcement:** Cannot apply, approve, or cancel a leave overlapping a `FINALIZED` or `PAID` payroll period.
5. **Attendance Synchronization:** On `APPROVED`, inside the same `UnitOfWork`, the system invokes `AttendanceFacade.markLeaveDates(...)` to set `AttendanceRecord.status = ON_LEAVE` (or `HALF_DAY` + leave marker for half-day leaves) for each working date in the range.

---

## 6. Workflow 6: End-to-End Payroll Run & Payslip Generation

### 6.1 Payroll Run State Machine

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Admin initiates PayrollRun for (year, month)
    DRAFT --> CALCULATED: Run calculation engine
    CALCULATED --> CALCULATED: Recalculate after attendance/salary fixes
    CALCULATED --> UNDER_REVIEW: Submit for review
    UNDER_REVIEW --> CALCULATED: Reopen for fixes
    UNDER_REVIEW --> APPROVED: Admin approves totals
    APPROVED --> FINALIZED: Finalize (LOCKS period + Generates immutable Payslips)
    FINALIZED --> PAID: Mark paid with payout reference
    DRAFT --> VOIDED: Cancel draft
    CALCULATED --> VOIDED: Cancel unfinalized run
    UNDER_REVIEW --> VOIDED: Cancel unfinalized run
```

### 6.2 Gross-to-Net Calculation Pipeline (Integer Minor Units)

For each active employee (plus employees terminated *within* the payroll period):
1. **Load Inputs:**
   - `PayrollRun` period `[periodStart, periodEnd]`, `prorationBasis` (`CALENDAR_DAYS` | `FIXED_30_DAYS` | `SCHEDULED_WORKING_DAYS`).
   - `EmployeeSalaryPackage` effective during `[periodStart, periodEnd]` (supports mid-month salary revisions by splitting sub-periods if an effective date falls inside the month, or picking the active effective package per sub-range!).
   - `AttendanceSummary` from `AttendanceFacade` + `LeaveSummary` from `LeaveFacade` for `[periodStart, periodEnd]`.
2. **Compute Payable Days & LOP:**
   - `unpaidDays = absentDays + unpaidLeaveDays + (halfDaysWithUnpaidHalf * 0.5)` (expressed in **basis points / half-day units**, e.g. `paidDayUnits` in integer tenths or halves to avoid floats!).
   - `payableDays = max(0, totalPeriodDays - unpaidDays - preJoiningOrPostTerminationDays)`.
3. **Prorate Earnings (Integer Safe):**
   - For each `EARNING` component:
     - If `prorationApplied`: `amountMinor = Math.round((monthlyAmountMinor * payableHalfDays) / totalPeriodHalfDays)` (using integer half-day units `days * 2` and deterministic half-up rounding).
     - Percentage components (e.g., HRA = 40% of Basic, or Statutory PF = 12% of Basic up to cap) compute cleanly via integer arithmetic: `Math.round((baseAmountMinor * basisPoints) / 10000)`.
   - Add approved overtime pay (`overtimeMinutes * hourlyRateMinor / 60`) and ad-hoc positive adjustments (`PayrollAdjustment` / bonus).
4. **Compute Deductions:**
   - Apply configured `DEDUCTION` components (e.g., Professional Tax, Provident Fund employee share, TDS placeholder, loan/advance recovery, ad-hoc deductions).
   - Guard invariant: `totalDeductionsMinor <= grossEarningsMinor` (or carry excess deduction into `arrearsRecovered`/`netPay = 0` flag with warning rather than generating negative salary!).
5. **Compute Net Pay & Persist Entries:**
   - `netPayMinor = grossEarningsMinor - totalDeductionsMinor`.
   - Persist `PayrollEntry` + `PayrollEntryLineItem`s + aggregate `PayrollRun` totals (`totalGrossMinor`, `totalDeductionsMinor`, `totalNetMinor`, `employeeCount`).

### 6.3 Finalization, Period Locking & Reversal Rules
- **Transition to `FINALIZED`:**
  1. Verifies zero unresolved `MISSED_PUNCH` records or shows explicit warning/override flag acknowledged by Admin.
  2. Atomically updates `PayrollRun.status = FINALIZED`, `finalizedAt`, `finalizedBy`.
  3. Generates one immutable `Payslip` record per `PayrollEntry` containing a frozen JSON snapshot of company legal details, employee snapshot (`name`, `code`, `department`, `designation`), attendance summary, and line items.
  4. Immediately activates `PayrollPeriodLockPort` for `[periodStart, periodEnd]`, blocking attendance regularizations, leave approvals, and retroactive salary edits for those dates.
- **Post-Finalization Corrections:**
  - Finalized payrolls are **never silently edited in-place** (accounting integrity).
  - Corrections are handled either via an **Off-Cycle Adjustment** in the subsequent month's payroll run (`arrear` / `recovery` line item) or an explicit audited **Reversal/Void** creating a compensating ledger entry before re-running.

### 6.4 Concurrency & Idempotency Rules
- Only one non-`VOIDED` `PayrollRun` is allowed per `(companyId, year, month)` enforced via partial unique constraint (`WHERE status <> 'VOIDED'`).
- `PayrollRun.version` optimistic concurrency prevents two admins from calculating or finalizing the same run simultaneously (`409 CONCURRENT_MODIFICATION`).
- Calculation, finalization, and attendance punches accept `Idempotency-Key` headers so network retries never double-create entries or payslips.

---

## 7. Workflow 7: Employee Separation & Offboarding

1. Company Admin initiates offboarding (`POST /api/v1/employees/:id/terminate`) with `terminationDate` and reason.
2. Inside `UnitOfWork`:
   - Updates `Employee.status = TERMINATED`, `terminationDate`.
   - Updates `CompanyMembership.status = SUSPENDED` (if linked).
   - Revokes all active `UserSession` records for that `companyId` (`IdentityFacade.revokeCompanySessions`) and bumps `sessionVersion`.
   - Cancels any future `PENDING` leave requests after `terminationDate` (restoring `pendingDays`).
   - Preserves all historical `AttendanceRecord`, `LeaveRequest`, and `Payslip` data intact; final prorated salary through `terminationDate` remains eligible in that month's `PayrollRun`.
