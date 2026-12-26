# 05 — Database Schema, Relationships & ERD (Target Specification)

> [!IMPORTANT]
> **Early-Phase Database Deferral Notice:**  
> This document specifies the complete relational schema and Prisma/PostgreSQL design target. In accordance with Phase 0–3 constraints, **no live PostgreSQL/Supabase connection, credentials, `.env` secrets, or live migrations are created or executed in early phases**. All entities defined here map 1:1 to TypeScript Domain/Repository interfaces backed by `InMemory*Repository` adapters until Phase 4.

---

## 1. Data Modeling Standards

1. **Primary Keys:** `UUID` (`String @id` generated in application/infrastructure using UUIDv7/v4 so IDs work identically in `InMemory` and `Prisma` adapters).
2. **Tenant Discriminator:** Every tenant-owned table carries `companyId String @db.Uuid` (non-null) as the leading column in composite indexes and uniqueness constraints.
3. **Monetary Precision:** All money fields use `BigInt` (or `Int` where bounded, standardized on `BigInt` / `Int` minor units e.g. `grossEarningsMinor`, `netPayMinor`) plus explicit `currency String @db.VarChar(3)`. **Zero `Float` or `Decimal` ambiguity in core money totals** (percentages/rates use integer basis points `bps`, e.g., `4000` = `40.00%`, and day fractions use integer half-day units or basis points `100 = 1.00 day`).
4. **Time & Date Precision:**
   - Instant timestamps: `DateTime @db.Timestamptz(6)` stored in UTC.
   - Calendar dates (`attendanceDate`, `holidayDate`, `startDate`, `endDate`, `effectiveFrom`): `DateTime @db.Date` (`YYYY-MM-DD`, timezone-neutral).
5. **Optimistic Concurrency:** Critical mutable aggregates (`LeaveBalance`, `AttendanceRecord`, `PayrollRun`, `EmployeeSalaryPackage`) carry `version Int @default(1)`.
6. **Immutability & Soft Archival:**
   - Financial/security records (`AttendancePunch`, `Payslip`, `AuditLog`) are **append-only / immutable**.
   - Master entities (`Branch`, `Department`, `WorkShift`, `SalaryComponent`, `Employee`) use status enums or `archivedAt` instead of hard deletes once referenced by historical payroll.

---

## 2. Entity-Relationship Diagrams

### 2.1 Platform, Identity, Tenancy & Employee Compensation

```mermaid
erDiagram
    User ||--o{ CompanyMembership : "belongs to"
    User ||--o{ UserSession : "holds"
    User ||--o{ SupportSession : "initiates (SuperAdmin)"
    Company ||--o{ CompanyMembership : "has"
    Company ||--o{ InviteToken : "issues"
    Company ||--o{ Branch : "operates"
    Company ||--o{ Department : "organizes"
    Company ||--o{ Designation : "defines"
    Company ||--o{ WorkShift : "schedules"
    Company ||--o{ HolidayCalendar : "maintains"
    HolidayCalendar ||--o{ Holiday : "contains"
    Company ||--o{ Employee : "employs"
    Branch ||--o{ Employee : "houses"
    Department ||--o{ Employee : "groups"
    Designation ||--o{ Employee : "classifies"
    Employee ||--o| CompanyMembership : "links login"
    Employee ||--o{ Employee : "reports to"
    Company ||--o{ SalaryComponent : "configures"
    Company ||--o{ SalaryStructureTemplate : "defines"
    SalaryStructureTemplate ||--o{ SalaryStructureTemplateItem : "comprises"
    SalaryComponent ||--o{ SalaryStructureTemplateItem : "referenced by"
    Employee ||--o{ EmployeeSalaryPackage : "assigned"
    EmployeeSalaryPackage ||--o{ EmployeeSalaryPackageItem : "contains"
    SalaryComponent ||--o{ EmployeeSalaryPackageItem : "priced via"
```

### 2.2 Attendance, Leave, Payroll & Audit

```mermaid
erDiagram
    Employee ||--o{ ShiftAssignment : "assigned"
    WorkShift ||--o{ ShiftAssignment : "template for"
    Employee ||--o{ AttendanceRecord : "daily record"
    WorkShift ||--o{ AttendanceRecord : "evaluated against"
    AttendanceRecord ||--o{ AttendancePunch : "composed of"
    AttendanceRecord ||--o{ AttendanceRegularizationRequest : "corrected via"
    Employee ||--o{ AttendanceRegularizationRequest : "submits"

    Company ||--o{ LeaveType : "configures"
    Employee ||--o{ LeaveBalance : "accrues"
    LeaveType ||--o{ LeaveBalance : "tracks"
    Employee ||--o{ LeaveRequest : "applies"
    LeaveType ||--o{ LeaveRequest : "categorizes"

    Company ||--o{ PayrollRun : "executes"
    PayrollRun ||--o{ PayrollEntry : "calculates"
    Employee ||--o{ PayrollEntry : "paid in"
    PayrollEntry ||--o{ PayrollEntryLineItem : "breaks down"
    PayrollEntry ||--o| Payslip : "freezes into"
    Company ||--o{ AuditLog : "records"
    Company ||--o{ NotificationOutbox : "queues"
```

---

## 3. Complete Entity & Schema Catalog

### 3.1 Platform & Identity Entities

| Entity | Key Columns & Types | Constraints & Indexes |
| :--- | :--- | :--- |
| **`User`** | `id` (UUID PK), `email` (CITEXT/VarChar unique), `passwordHash` (Text), `fullName` (VarChar), `platformRole` (`NONE` \| `SUPER_ADMIN`), `status` (`ACTIVE` \| `SUSPENDED`), `sessionVersion` (Int default 1), `lastLoginAt` (Timestamptz?), `createdAt`, `updatedAt` | `UNIQUE(email)` |
| **`UserSession`** | `id` (UUID PK), `userId` (UUID FK -> User), `activeCompanyId` (UUID? FK -> Company), `tokenFamily` (UUID), `ipAddress` (VarChar?), `userAgent` (VarChar?), `expiresAt` (Timestamptz), `revokedAt` (Timestamptz?), `createdAt`, `lastSeenAt` (Timestamptz) | `INDEX(userId, revokedAt)`, `INDEX(expiresAt)` |
| **`CompanyMembership`** | `id` (UUID PK), `companyId` (UUID FK -> Company), `userId` (UUID FK -> User), `employeeId` (UUID? FK -> Employee), `role` (`COMPANY_ADMIN` \| `EMPLOYEE`), `status` (`INVITED` \| `ACTIVE` \| `SUSPENDED`), `createdAt`, `updatedAt` | `UNIQUE(companyId, userId)`, `UNIQUE(companyId, employeeId)`, `INDEX(userId)` |
| **`InviteToken`** | `id` (UUID PK), `companyId` (UUID FK -> Company), `membershipId` (UUID FK -> CompanyMembership), `email` (VarChar), `tokenHash` (Char(64) unique), `expiresAt` (Timestamptz), `usedAt` (Timestamptz?), `createdByUserId` (UUID), `createdAt` | `UNIQUE(tokenHash)`, `INDEX(companyId, email)` |
| **`PasswordResetToken`** | `id` (UUID PK), `userId` (UUID FK -> User), `tokenHash` (Char(64) unique), `expiresAt` (Timestamptz), `usedAt` (Timestamptz?), `createdAt` | `UNIQUE(tokenHash)`, `INDEX(userId)` |
| **`PlatformSetting`** | `key` (VarChar PK), `valueJson` (JsonB), `updatedByUserId` (UUID), `updatedAt` | PK `(key)` |
| **`SupportSession`** | `id` (UUID PK), `superAdminUserId` (UUID FK -> User), `targetCompanyId` (UUID FK -> Company), `reason` (Text), `ticketRef` (VarChar?), `expiresAt` (Timestamptz), `endedAt` (Timestamptz?), `createdAt` | `INDEX(targetCompanyId, createdAt)` |

### 3.2 Company & Organizational Structure Entities

| Entity | Key Columns & Types | Constraints & Indexes |
| :--- | :--- | :--- |
| **`Company`** | `id` (UUID PK), `name` (VarChar), `slug` (VarChar unique), `legalName` (VarChar?), `taxIdentifier` (VarChar?), `timezone` (VarChar default `'Asia/Kolkata'`), `currency` (Char(3) default `'INR'`), `prorationBasis` (`CALENDAR_DAYS` \| `FIXED_30_DAYS` \| `SCHEDULED_WORKING_DAYS`), `payrollCycleDay` (Int default 1), `planTier` (`STARTER` \| `GROWTH` \| `ENTERPRISE`), `status` (`TRIAL` \| `ACTIVE` \| `SUSPENDED` \| `ARCHIVED`), `maxEmployees` (Int), `createdAt`, `updatedAt` | `UNIQUE(slug)`, `INDEX(status)` |
| **`Branch`** | `id` (UUID PK), `companyId` (UUID FK), `name` (VarChar), `code` (VarChar), `timezone` (VarChar?), `address` (Text?), `isHeadquarters` (Boolean), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, code)`, `INDEX(companyId, isActive)` |
| **`Department`** | `id` (UUID PK), `companyId` (UUID FK), `name` (VarChar), `code` (VarChar), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, code)` |
| **`Designation`** | `id` (UUID PK), `companyId` (UUID FK), `title` (VarChar), `code` (VarChar), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, code)` |
| **`WorkShift`** | `id` (UUID PK), `companyId` (UUID FK), `name` (VarChar), `code` (VarChar), `startTimeMinutes` (Int, 0–1439), `endTimeMinutes` (Int, 0–1439), `isOvernight` (Boolean), `breakMinutes` (Int), `graceLateMinutes` (Int), `halfDayThresholdMinutes` (Int), `fullDayThresholdMinutes` (Int), `overtimeEligible` (Boolean), `overtimeThresholdMinutes` (Int), `weeklyOffDaysJson` (JsonB — array of 0..6 ISO weekdays), `isDefault` (Boolean), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, code)`, `INDEX(companyId, isActive)` |
| **`HolidayCalendar`** | `id` (UUID PK), `companyId` (UUID FK), `year` (Int), `name` (VarChar), `branchId` (UUID? FK -> Branch), `isDefault` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, year, branchId)` |
| **`Holiday`** | `id` (UUID PK), `companyId` (UUID FK), `calendarId` (UUID FK -> HolidayCalendar), `holidayDate` (Date), `name` (VarChar), `isOptional` (Boolean), `createdAt` | `UNIQUE(calendarId, holidayDate)`, `INDEX(companyId, holidayDate)` |

### 3.3 Employee & Compensation Entities

| Entity | Key Columns & Types | Constraints & Indexes |
| :--- | :--- | :--- |
| **`Employee`** | `id` (UUID PK), `companyId` (UUID FK), `employeeCode` (VarChar), `firstName` (VarChar), `lastName` (VarChar), `workEmail` (VarChar), `phone` (VarChar?), `branchId` (UUID FK), `departmentId` (UUID? FK), `designationId` (UUID? FK), `defaultShiftId` (UUID FK -> WorkShift), `managerId` (UUID? self-FK), `employmentType` (`FULL_TIME` \| `PART_TIME` \| `CONTRACT`), `status` (`INVITED` \| `ACTIVE` \| `ON_LEAVE` \| `SUSPENDED` \| `TERMINATED`), `joiningDate` (Date), `terminationDate` (Date?), `taxRegimeOrInfoJson` (JsonB?), `bankAccountMasked` (VarChar?), `createdAt`, `updatedAt` | `UNIQUE(companyId, employeeCode)`, `UNIQUE(companyId, workEmail)`, `INDEX(companyId, status)`, `INDEX(companyId, branchId)` |
| **`SalaryComponent`** | `id` (UUID PK), `companyId` (UUID FK), `code` (VarChar), `name` (VarChar), `category` (`EARNING` \| `DEDUCTION` \| `EMPLOYER_CONTRIBUTION`), `calcType` (`FIXED` \| `PERCENT_OF_BASIC` \| `PERCENT_OF_GROSS` \| `STATUTORY_PLACEHOLDER`), `defaultBasisPoints` (Int?), `isProrated` (Boolean), `isTaxable` (Boolean), `displayOrder` (Int), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, code)`, `INDEX(companyId, category)` |
| **`SalaryStructureTemplate`** | `id` (UUID PK), `companyId` (UUID FK), `name` (VarChar), `description` (Text?), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, name)` |
| **`SalaryStructureTemplateItem`** | `id` (UUID PK), `companyId` (UUID FK), `templateId` (UUID FK), `componentId` (UUID FK), `calcTypeOverride` (`FIXED` \| `PERCENT_OF_BASIC` \| `PERCENT_OF_GROSS`?), `amountMinor` (BigInt?), `basisPoints` (Int?), `sortOrder` (Int) | `UNIQUE(templateId, componentId)` |
| **`EmployeeSalaryPackage`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `templateId` (UUID? FK), `currency` (Char(3)), `monthlyCtcMinor` (BigInt), `effectiveFrom` (Date), `effectiveTo` (Date?), `version` (Int default 1), `createdByUserId` (UUID), `createdAt`, `updatedAt` | `INDEX(companyId, employeeId, effectiveFrom)` |
| **`EmployeeSalaryPackageItem`** | `id` (UUID PK), `companyId` (UUID FK), `packageId` (UUID FK), `componentId` (UUID FK), `calcType` (`FIXED` \| `PERCENT_OF_BASIC` \| `PERCENT_OF_GROSS`), `amountMinor` (BigInt?), `basisPoints` (Int?) | `UNIQUE(packageId, componentId)` |

### 3.4 Attendance Entities

| Entity | Key Columns & Types | Constraints & Indexes |
| :--- | :--- | :--- |
| **`ShiftAssignment`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `shiftId` (UUID FK), `effectiveFrom` (Date), `effectiveTo` (Date?), `createdAt` | `INDEX(companyId, employeeId, effectiveFrom)` |
| **`AttendanceRecord`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `attendanceDate` (Date), `shiftId` (UUID FK), `status` (`PRESENT` \| `LATE` \| `HALF_DAY` \| `ABSENT` \| `ON_LEAVE` \| `HOLIDAY` \| `WEEKLY_OFF` \| `MISSED_PUNCH`), `firstCheckInUtc` (Timestamptz?), `lastCheckOutUtc` (Timestamptz?), `workedMinutes` (Int default 0), `breakMinutes` (Int default 0), `lateMinutes` (Int default 0), `overtimeMinutes` (Int default 0), `isRegularized` (Boolean default false), `regularizationId` (UUID?), `leaveRequestId` (UUID?), `notes` (Text?), `version` (Int default 1), `createdAt`, `updatedAt` | `UNIQUE(companyId, employeeId, attendanceDate)`, `INDEX(companyId, attendanceDate, status)` |
| **`AttendancePunch`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `attendanceRecordId` (UUID FK), `punchType` (`CHECK_IN` \| `BREAK_START` \| `BREAK_END` \| `CHECK_OUT`), `occurredAtUtc` (Timestamptz), `source` (`WEB` \| `MOBILE_WEB` \| `ADMIN_OVERRIDE` \| `REGULARIZATION`), `ipAddress` (VarChar?), `metadataJson` (JsonB?), `idempotencyKey` (VarChar?), `createdAt` | `UNIQUE(companyId, employeeId, idempotencyKey)`, `INDEX(attendanceRecordId, occurredAtUtc)` |
| **`AttendanceRegularizationRequest`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `attendanceRecordId` (UUID? FK), `attendanceDate` (Date), `requestedCheckInUtc` (Timestamptz?), `requestedCheckOutUtc` (Timestamptz?), `reason` (Text), `status` (`PENDING` \| `APPROVED` \| `REJECTED` \| `CANCELLED`), `reviewedByUserId` (UUID?), `reviewedAt` (Timestamptz?), `reviewComment` (Text?), `version` (Int default 1), `createdAt`, `updatedAt` | `INDEX(companyId, status, createdAt)`, `INDEX(companyId, employeeId, attendanceDate)` |

### 3.5 Leave Entities

| Entity | Key Columns & Types | Constraints & Indexes |
| :--- | :--- | :--- |
| **`LeaveType`** | `id` (UUID PK), `companyId` (UUID FK), `code` (VarChar), `name` (VarChar), `isPaid` (Boolean), `annualQuotaHalfDays` (Int — e.g. 24 = 12.0 days), `maxCarryForwardHalfDays` (Int), `allowHalfDay` (Boolean), `allowNegative` (Boolean), `isActive` (Boolean), `createdAt`, `updatedAt` | `UNIQUE(companyId, code)` |
| **`LeaveBalance`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `leaveTypeId` (UUID FK), `leaveYear` (Int), `allocatedHalfDays` (Int), `carriedForwardHalfDays` (Int), `usedHalfDays` (Int), `pendingHalfDays` (Int), `version` (Int default 1), `updatedAt` | `UNIQUE(companyId, employeeId, leaveTypeId, leaveYear)` |
| **`LeaveRequest`** | `id` (UUID PK), `companyId` (UUID FK), `employeeId` (UUID FK), `leaveTypeId` (UUID FK), `startDate` (Date), `endDate` (Date), `halfDayPortion` (`NONE` \| `FIRST_HALF` \| `SECOND_HALF`), `totalHalfDays` (Int), `reason` (Text), `status` (`PENDING` \| `APPROVED` \| `REJECTED` \| `CANCELLED`), `reviewedByUserId` (UUID?), `reviewedAt` (Timestamptz?), `reviewComment` (Text?), `version` (Int default 1), `createdAt`, `updatedAt` | `INDEX(companyId, status, startDate)`, `INDEX(companyId, employeeId, startDate, endDate)` |

### 3.6 Payroll & Cross-Cutting Entities

| Entity | Key Columns & Types | Constraints & Indexes |
| :--- | :--- | :--- |
| **`PayrollRun`** | `id` (UUID PK), `companyId` (UUID FK), `year` (Int), `month` (Int, 1–12), `periodStart` (Date), `periodEnd` (Date), `currency` (Char(3)), `status` (`DRAFT` \| `CALCULATED` \| `UNDER_REVIEW` \| `APPROVED` \| `FINALIZED` \| `PAID` \| `VOIDED`), `employeeCount` (Int default 0), `totalGrossMinor` (BigInt default 0), `totalDeductionsMinor` (BigInt default 0), `totalNetMinor` (BigInt default 0), `paymentRef` (VarChar?), `paidAt` (Timestamptz?), `finalizedAt` (Timestamptz?), `finalizedByUserId` (UUID?), `voidReason` (Text?), `version` (Int default 1), `createdByUserId` (UUID), `createdAt`, `updatedAt` | Partial unique index `UNIQUE(companyId, year, month) WHERE status <> 'VOIDED'`, `INDEX(companyId, status)` |
| **`PayrollEntry`** | `id` (UUID PK), `companyId` (UUID FK), `payrollRunId` (UUID FK), `employeeId` (UUID FK), `salaryPackageId` (UUID? FK), `periodDaysHalf` (Int), `payableDaysHalf` (Int), `lopDaysHalf` (Int), `overtimeMinutes` (Int), `grossEarningsMinor` (BigInt), `totalDeductionsMinor` (BigInt), `employerContribMinor` (BigInt), `netPayMinor` (BigInt), `warningsJson` (JsonB?), `createdAt`, `updatedAt` | `UNIQUE(payrollRunId, employeeId)`, `INDEX(companyId, employeeId)` |
| **`PayrollEntryLineItem`** | `id` (UUID PK), `companyId` (UUID FK), `payrollEntryId` (UUID FK), `componentId` (UUID? FK), `code` (VarChar), `name` (VarChar), `category` (`EARNING` \| `DEDUCTION` \| `EMPLOYER_CONTRIBUTION`), `amountMinor` (BigInt), `isAdjustment` (Boolean default false), `notes` (Text?) | `INDEX(payrollEntryId)` |
| **`Payslip`** | `id` (UUID PK), `companyId` (UUID FK), `payrollRunId` (UUID FK), `payrollEntryId` (UUID unique FK), `employeeId` (UUID FK), `year` (Int), `month` (Int), `payslipNumber` (VarChar), `currency` (Char(3)), `grossEarningsMinor` (BigInt), `totalDeductionsMinor` (BigInt), `netPayMinor` (BigInt), `snapshotJson` (JsonB — frozen company, employee, attendance & line-item breakdown), `issuedAt` (Timestamptz) | `UNIQUE(companyId, payslipNumber)`, `UNIQUE(companyId, employeeId, year, month, payrollRunId)` |
| **`AuditLog`** | `id` (UUID PK), `scope` (`PLATFORM` \| `TENANT`), `companyId` (UUID?), `actorUserId` (UUID?), `actorRole` (VarChar), `supportSessionId` (UUID?), `action` (VarChar — e.g. `PAYROLL_FINALIZED`), `entityType` (VarChar), `entityId` (UUID?), `beforeJson` (JsonB?), `afterJson` (JsonB?), `ipAddress` (VarChar?), `requestId` (VarChar), `occurredAt` (Timestamptz) | `INDEX(companyId, occurredAt DESC)`, `INDEX(scope, action, occurredAt DESC)` |
| **`NotificationOutbox`** | `id` (UUID PK), `companyId` (UUID?), `recipientUserId` (UUID?), `recipientEmail` (VarChar?), `channel` (`IN_APP` \| `EMAIL`), `templateKey` (VarChar), `payloadJson` (JsonB), `status` (`PENDING` \| `SENT` \| `FAILED`), `readAt` (Timestamptz?), `attempts` (Int default 0), `createdAt`, `sentAt` (Timestamptz?) | `INDEX(recipientUserId, channel, readAt)`, `INDEX(status, createdAt)` |

---

## 4. PostgreSQL Row-Level Security (RLS) Target Policy (Phase 4+)

When PostgreSQL connectivity is introduced in Phase 4, every tenant-scoped table enables RLS as a second perimeter behind the Application/Repository `TenantContext`:

```sql
-- Target template (NOT executed in Phases 0-3)
ALTER TABLE "AttendanceRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AttendanceRecord" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON "AttendanceRecord"
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
```

- `PrismaUnitOfWork` sets `SELECT set_config('app.current_company_id', $1, true)` inside every tenant transaction (`is_local = true` guarantees settings automatically clear on `COMMIT`/`ROLLBACK` so pooled connections never leak tenant state).
- Platform operations (`SUPER_ADMIN` control plane) use a dedicated non-tenant policy or explicit service role scoped exclusively to platform tables (`Company`, `User`, `PlatformSetting`, `SupportSession`).
