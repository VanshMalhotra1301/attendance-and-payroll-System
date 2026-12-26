-- Bhawani Auto Parts — Supabase PostgreSQL Hardening, Append-Only Audit Trigger & RLS Lockdown
-- 1. Prevent UPDATE or DELETE on append-only activity_logs table at PostgreSQL layer
CREATE OR REPLACE FUNCTION prevent_activity_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'activity_logs table is strictly append-only; UPDATE and DELETE operations are prohibited.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_activity_logs_immutable ON "activity_logs";
CREATE TRIGGER trg_activity_logs_immutable
  BEFORE UPDATE OR DELETE ON "activity_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_activity_log_mutation();

-- 2. Partial unique index preventing duplicate non-voided payroll runs for the same year & month
CREATE UNIQUE INDEX IF NOT EXISTS "uq_payroll_runs_active_period_single_org"
  ON "payroll_runs"("year", "month")
  WHERE "status" <> 'VOIDED';

-- 3. Enable Row Level Security (RLS) on all public tables with no anon/authenticated policies.
--    This blocks any external reads/writes through Supabase PostgREST using the publishable/anon key,
--    while server-side Prisma connections running as the `postgres` owner/BYPASSRLS role operate normally.
ALTER TABLE "organisation_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invite_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "designations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "work_shifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holiday_calendars" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "salary_components" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "salary_structure_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "salary_structure_template_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_salary_packages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_salary_package_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_punches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_regularization_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_entry_line_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payslips" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "salary_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_advances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "advance_repayments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "activity_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_outbox" ENABLE ROW LEVEL SECURITY;
