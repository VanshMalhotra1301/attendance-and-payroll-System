-- Additive performance indexes for multi-user sessions, employee directory, salary packages, attendance, and payroll payments
-- Safe on live databases: CREATE INDEX IF NOT EXISTS only, no table rewrites or data mutations.

CREATE INDEX IF NOT EXISTS "user_sessions_userId_revokedAt_expiresAt_idx"
  ON "user_sessions"("userId", "revokedAt", "expiresAt");

CREATE INDEX IF NOT EXISTS "user_sessions_userId_lastSeenAt_idx"
  ON "user_sessions"("userId", "lastSeenAt" DESC);

CREATE INDEX IF NOT EXISTS "employees_archivedAt_status_idx"
  ON "employees"("archivedAt", "status");

CREATE INDEX IF NOT EXISTS "employee_salary_packages_employeeId_effectiveFrom_createdAt_idx"
  ON "employee_salary_packages"("employeeId", "effectiveFrom" DESC, "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "attendance_records_employeeId_attendanceDate_idx"
  ON "attendance_records"("employeeId", "attendanceDate" DESC);

CREATE INDEX IF NOT EXISTS "salary_payments_payrollEntryId_status_idx"
  ON "salary_payments"("payrollEntryId", "status");

CREATE INDEX IF NOT EXISTS "salary_payments_status_createdAt_idx"
  ON "salary_payments"("status", "createdAt" DESC);
