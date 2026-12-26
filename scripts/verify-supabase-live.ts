import { getRuntimeConfig } from '../src/infrastructure/config/runtime';
import { getAppContainer } from '../src/infrastructure/container';
import { getPrismaClient, pingDatabase } from '../src/infrastructure/persistence/prisma/prisma-client';
import { requirePermission } from '../src/server/auth/guards';

async function main() {
  const config = getRuntimeConfig();
  if (config.adapterMode !== 'prisma') {
    throw new Error(`Expected ADAPTER_MODE=prisma, received "${config.adapterMode}".`);
  }

  const pingOk = await pingDatabase();
  if (!pingOk) {
    throw new Error('pingDatabase() failed against live Supabase PostgreSQL.');
  }

  const prisma = getPrismaClient();
  const container = getAppContainer();

  const [tableCountRows, orgRow, branches, usersCount, employeeCount, payrollRunCount] =
    await Promise.all([
      prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT COUNT(*)::bigint AS cnt
        FROM pg_tables
        WHERE schemaname = 'public' AND rowsecurity = true
      `,
      prisma.organisationSettings.findFirst(),
      prisma.branch.count(),
      prisma.user.count(),
      prisma.employee.count(),
      prisma.payrollRun.count(),
    ]);

  const rlsTableCount = Number(tableCountRows[0]?.cnt ?? 0n);
  if (rlsTableCount < 35) {
    throw new Error(`Expected >= 35 public tables with RLS enabled, found ${rlsTableCount}.`);
  }
  if (!orgRow || !orgRow.businessName.includes('Bhawani Auto Parts')) {
    throw new Error('OrganisationSettings missing or unexpected in live Supabase DB.');
  }

  const ownerEmail = process.env.VERIFY_OWNER_EMAIL ?? 'owner@bhawaniauto.local';
  const ownerPassword = process.env.VERIFY_OWNER_PASSWORD ?? 'Owner#2026!';
  const ownerLogin = await container.services.auth.login(
    { email: ownerEmail, password: ownerPassword },
    { ipAddress: '127.0.0.1', userAgent: 'verify-supabase-live', requestId: 'live_smoke_1' },
  );

  const principal = await requirePermission('payroll:manage', {
    rawToken: ownerLogin.signedToken,
    container,
    requestId: 'live_smoke_2',
  });
  const settings = await container.services.company.getSettings(principal.ctx);

  const [employeesPage, runsPage, payslipsPage, auditPage] = await Promise.all([
    container.services.employee.listEmployees(
      principal.ctx,
      { includeArchived: false },
      { page: 1, pageSize: 20 },
    ),
    container.services.payroll.listRuns(principal.ctx, { page: 1, pageSize: 10 }),
    container.services.payroll.listPayslips(principal.ctx, { page: 1, pageSize: 10 }),
    container.services.audit.listLogs(principal.ctx, {}, { page: 1, pageSize: 10 }),
  ]);

  let triggerBlockedMutation = false;
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE "activity_logs" SET "action" = 'TAMPERED' WHERE id = (SELECT id FROM "activity_logs" LIMIT 1)`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('strictly append-only')) {
      triggerBlockedMutation = true;
    }
  }
  if (!triggerBlockedMutation) {
    throw new Error('Expected trg_activity_logs_immutable PostgreSQL trigger to block UPDATE.');
  }

  await container.services.auth.logout(principal.sessionId);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let rlsPostgrestLocked = false;
  if (supabaseUrl && supabaseAnonKey) {
    const res = await fetch(`${supabaseUrl}/rest/v1/users?select=id,email`, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
    });
    if (res.status === 401 || res.status === 403) {
      rlsPostgrestLocked = true;
    } else if (res.ok) {
      const rows = (await res.json()) as unknown[];
      if (Array.isArray(rows) && rows.length === 0) {
        rlsPostgrestLocked = true;
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        databaseConnected: true,
        adapterMode: config.adapterMode,
        rlsEnabledPublicTables: rlsTableCount,
        organisation: settings.businessName,
        branches,
        usersCount,
        employeeCount,
        payrollRunCount,
        employeesViaService: employeesPage.totalItems,
        runsViaService: runsPage.totalItems,
        payslipsViaService: payslipsPage.totalItems,
        auditLogsViaService: auditPage.totalItems,
        triggerBlockedMutation,
        rlsPostgrestLocked,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error('Live Supabase verification FAILED:', err);
    process.exit(1);
  })
  .finally(async () => {
    await getPrismaClient().$disconnect();
  });
