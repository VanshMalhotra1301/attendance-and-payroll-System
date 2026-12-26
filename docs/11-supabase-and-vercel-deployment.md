# Supabase PostgreSQL Integration & Vercel Deployment Guide

## Architecture Summary

The **Bhawani Auto Parts** HR, Attendance & Payroll portal now connects directly to **Supabase PostgreSQL** via Prisma (`@prisma/client`) using the Repository and Unit-of-Work boundaries defined in Phases 0–9:

- **Adapter Switching (`src/infrastructure/config/runtime.ts`)**:
  - `ADAPTER_MODE=prisma` (default in production / when `DATABASE_URL` is configured): uses `PrismaClient`, `PrismaUnitOfWork`, and all PostgreSQL repositories in `src/infrastructure/persistence/prisma/`.
  - `ADAPTER_MODE=memory` (isolated automated tests only): uses in-memory snapshots (`vitest.config.ts` & `playwright.config.ts`). In-memory mode is blocked in production (`NODE_ENV=production` / `VERCEL_ENV=production`) with `SECURITY_VIOLATION`.
- **Supabase Security Lockdown (`0002_audit_triggers_and_rls`)**:
  - Row Level Security (`ENABLE ROW LEVEL SECURITY`) is enabled across all 35 `public` tables with zero `anon` / `authenticated` policies so unauthenticated Supabase PostgREST queries via the publishable key are denied by default.
  - Append-only protection (`trg_activity_logs_immutable`) prevents `UPDATE` or `DELETE` on `activity_logs` at the PostgreSQL trigger level.
  - Partial unique index `uq_payroll_runs_active_period_single_org` prevents duplicate non-voided payroll runs for the same year & month.

---

## Vercel Environment Variables

Before deploying to Vercel, add the following Environment Variables in **Vercel Project Settings -> Environment Variables** (`Production` and `Preview`):

| Variable | Value / Source | Notes |
| --- | --- | --- |
| `ADAPTER_MODE` | `prisma` | Enforces Supabase PostgreSQL persistence |
| `DATABASE_URL` | Supabase **Transaction Pooler** URI (port `6543`, `?pgbouncer=true&sslmode=require`) | **Important:** Vercel Serverless Functions run on AWS IPv4 networking. Direct `db.<ref>.supabase.co:5432` resolves to IPv6 unless Supabase IPv4 add-on is enabled. Use the **Transaction pooler** string from Supabase Dashboard -> **Connect** (`postgresql://postgres.<project-ref>:[URL-ENCODED-PASSWORD]@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require`). |
| `DIRECT_URL` | `postgresql://postgres:[URL-ENCODED-PASSWORD]@db.<project-ref>.supabase.co:5432/postgres?sslmode=require` | Direct port `5432` URI used by Prisma CLI migrations (`prisma migrate deploy`). |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `<your-supabase-publishable-key>` | Public/publishable client key |
| `SESSION_SIGNING_SECRET` | 64+ character random hex string | Generate via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `APP_URL` | `https://<your-project>.vercel.app` | Canonical HTTPS deployment URL |
| `DISABLE_MOCK_AUTH` | `true` | Disables demo login shortcuts and dev token previews |

> Note: Special characters in database passwords must be URL-encoded inside connection strings (`@` -> `%40`, `#` -> `%23`).

---

## Database & Deployment Commands

1. **Generate Prisma Client** (also runs automatically via `postinstall` and `npm run build`):
   ```bash
   npm run db:generate
   ```
2. **Apply Migrations to Supabase**:
   ```bash
   npm run db:migrate
   ```
3. **Seed Initial Bhawani Auto Parts Organisation & Staff Accounts (Idempotent)**:
   ```bash
   npm run db:seed
   ```
4. **Verify Health Endpoint after Deploying to Vercel**:
   `GET https://<your-project>.vercel.app/api/v1/health` should return HTTP `200` with `"adapterMode": "prisma"` and `"databaseConnected": true`.
