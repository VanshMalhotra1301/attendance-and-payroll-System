# Bhawani Auto Parts — Data Export, Archival & Database Backup / Restore Runbook

> **Scope:** Internal HR, Attendance, Leave & Payroll System for **Bhawani Auto Parts Pvt. Ltd.**  
> **Operational Standard:** PostgreSQL 16 (Supabase in final deployment phase) + Point-in-Time Recovery (PITR) + Append-Only Audit Retention.

---

## 1. Authorised Application Data Exports (In-App)

Authorised personnel can export human-readable reports and records from `/admin/reports`:

| Export Dataset | Minimum Capability | Supported Formats | Restricted Data Notes |
| --- | --- | --- | --- |
| Employee Directory | `reports:employee:read` + `reports:export` | CSV, XLSX, PDF | Excludes salary figures unless actor also holds salary read rights. |
| Daily & Monthly Attendance | `reports:employee:read` + `reports:export` | CSV, XLSX, PDF | Scoped strictly to Bhawani Auto Parts records; preserves separated staff history. |
| Employee-Wise Attendance / Late / Overtime / Leave | `reports:employee:read` + `reports:export` | CSV, XLSX, PDF | Evaluated in `Asia/Kolkata`. |
| Monthly Payroll & Payslip Register | `reports:payroll:read` + `reports:export` | CSV, XLSX, PDF | Restricted strictly to `OWNER` and `ACCOUNTS_MANAGER` (blocked for `HR_MANAGER`). |
| Salary Payments & Settlement History | `reports:payroll:read` + `reports:export` | CSV, XLSX, PDF | Restricted to `OWNER` / `ACCOUNTS_MANAGER`. |
| Employee Advances & Recoveries | `reports:payroll:read` + `reports:export` | CSV, XLSX, PDF | Restricted to `OWNER` / `ACCOUNTS_MANAGER`. |
| Salary Structure History | `reports:payroll:read` + `reports:export` | CSV, XLSX, PDF | Full revision timeline (`effectiveFrom` / `effectiveTo`). |
| Organisation Read-Only JSON Backup Snapshot | `backup:export` (**OWNER only**) | Checksummed JSON (`GET /api/v1/backups/export`) | Automatically strips password hashes, reset tokens, and session secrets; attaches `X-Backup-Checksum-Sha256`. |

> **Critical Safety Control:** No destructive database restore endpoint or UI button exists inside `/admin` or `/employee`. Ordinary administrators cannot overwrite production state from the browser.

---

## 2. Employee Record Archival & Exit Retention Strategy

1. When an employee resigns, retires, or separates (`POST /api/v1/employees/[id]/archive`):
   - Their `Employee.status` transitions to `TERMINATED`, `archivedAt`, `terminationDate`, `lastWorkingDate`, `exitType`, `exitReason`, and `exitNotes` are recorded, and any active login `User` sessions are revoked immediately (`sessionVersion` bumped + active sessions marked revoked).
   - **Never delete historical rows:** Historical `AttendanceRecord`, `LeaveRequest`, `EmployeeSalaryPackage`, `PayrollEntry`, `Payslip`, `SalaryPayment`, `EmployeeAdvance`, `EmployeeDocument`, and `ActivityLog` rows are **never deleted or cascade-purged**.
   - Statutory payroll audits, Form-16 queries, and PF/ESI reconciliation for separated employees remain 100% reproducible indefinitely.
2. **Audit Log Retention:** `activity_logs` is protected at the database layer (`prisma/sql/rls_policies.sql`) via `BEFORE UPDATE OR DELETE` trigger (`prevent_activity_log_mutation()`) rejecting any mutation or purge attempt.

---

## 3. PostgreSQL Automated Backup Schedule (Production Target)

Once Supabase PostgreSQL is connected in the final deployment phase:

1. **Automated Daily Logical Backups (Supabase):** Enabled daily at `02:00 IST` (`20:30 UTC`), retained for minimum **30 days**.
2. **Point-in-Time Recovery (PITR) / WAL Archiving:** Enabled continuously so the database can rewind to any 1-second timestamp prior to an incident or accidental script execution.
3. **Monthly Offsite Encrypted Dump (Payroll Close):** Immediately after monthly payroll finalization (typically 1st–5th of each month), run an encrypted automated logical dump outside Vercel/Supabase using GitHub Actions or an operations bastion:

```bash
# Run on secured operations host with restricted DB dump credentials
pg_dump "$DIRECT_DATABASE_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="bhawani_payroll_$(date -u +%Y%m%dT%H%M%SZ).dump"

sha256sum bhawani_payroll_*.dump > bhawani_payroll.sha256
# Encrypt before offsite upload (age / GPG / KMS)
gpg --symmetric --cipher-algo AES256 bhawani_payroll_*.dump
```

---

## 4. Safe Database Restore Procedure (Runbook)

**Prerequisites:** Must be approved in writing by the `OWNER` / Managing Director and executed ONLY by an infrastructure operator via CLI against a staging verification instance first.

1. **Isolate & Prevent Writes:**
   - Put Bhawani Auto Parts portal into maintenance mode (`503 Maintenance`) in Vercel / environment flag so no concurrent punches or payroll settlements occur during recovery.
2. **Verify Backup Integrity:**
   ```bash
   sha256sum -c bhawani_payroll.sha256
   gpg --decrypt bhawani_payroll_20261231.dump.gpg > restore_candidate.dump
   ```
3. **Restore to Isolated Staging / Recovery Database First (Mandatory):**
   ```bash
   pg_restore \
     --clean \
     --if-exists \
     --no-owner \
     --no-privileges \
     --dbname="$STAGING_RECOVERY_DATABASE_URL" \
     restore_candidate.dump
   ```
4. **Reconciliation Verification Checklist (Staging):**
   - Compare row counts across `employees`, `attendance_records`, `payroll_runs`, `payslips`, `salary_payments`, and `activity_logs`.
   - Verify checksum totals of the latest finalized `PayrollRun` (`total_gross_minor`, `total_net_minor`).
   - Verify trigger integrity (`prevent_activity_log_mutation` on `activity_logs`).
5. **Promote / Cut Over & Audit:**
   - Only after staging reconciliation passes 100%, execute PITR recovery or promote verified DB, verify `npm run prisma:validate`, re-run smoke checks, lift maintenance mode, and record a post-incident audit note.
