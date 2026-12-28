import { execFile, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const port = 3109;
const baseUrl = `http://127.0.0.1:${port}`;

async function stopServer(pid?: number) {
  if (!pid) return;
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      execFile('taskkill', ['/pid', String(pid), '/f', '/t'], () => resolve());
    });
  } else {
    process.kill(pid, 'SIGTERM');
  }
}

async function main() {
  const stderrLines: string[] = [];
  const srv = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['next', 'start', '-p', String(port)],
    {
      env: { ...process.env, NODE_ENV: 'production' },
      shell: process.platform === 'win32',
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  srv.stderr.on('data', (chunk: Buffer) => {
    stderrLines.push(chunk.toString());
    if (stderrLines.length > 40) stderrLines.shift();
  });

  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${baseUrl}/api/v1/health`);
        if (res.ok) {
          const json = (await res.json()) as {
            data?: {
              databaseConnected?: boolean;
              adapterMode?: string;
              mockAuthAllowed?: boolean;
            };
          };
          console.log('HEALTH:', JSON.stringify(json.data));
          if (
            !json.data?.databaseConnected ||
            json.data?.adapterMode !== 'prisma' ||
            json.data?.mockAuthAllowed !== false
          ) {
            throw new Error(`Unexpected health payload: ${JSON.stringify(json)}`);
          }
          ready = true;
          break;
        }
      } catch {
        // Server still booting
      }
      await delay(500);
    }

    if (!ready) {
      throw new Error('Production Next.js server did not become healthy on port 3109.');
    }

    const unauthRes = await fetch(`${baseUrl}/api/v1/employees`);
    if (unauthRes.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated /api/v1/employees, got ${unauthRes.status}`);
    }

    const rootRes = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    const rootLocation = rootRes.headers.get('location') ?? '';
    if (![302, 307, 308].includes(rootRes.status) || !rootLocation.endsWith('/login')) {
      throw new Error(`Expected / to redirect unauthenticated requests to /login, got ${rootRes.status} -> ${rootLocation}`);
    }

    const loginPageHtml = await (await fetch(`${baseUrl}/login`)).text();
    if (
      loginPageHtml.includes('Role Access Personas') ||
      loginPageHtml.includes('Owner#2026!') ||
      loginPageHtml.includes('DEMO_PERSONAS')
    ) {
      throw new Error('Demo persona quick-fill or credentials leaked into production /login page!');
    }

    const ownerEmail = process.env.VERIFY_OWNER_EMAIL ?? 'owner@bhawaniauto.local';
    const ownerPassword = process.env.VERIFY_OWNER_PASSWORD ?? 'Owner#2026!';
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: ownerPassword }),
    });
    const loginJson = (await loginRes.json()) as {
      ok?: boolean;
      data?: { actor?: { role?: string; organisationName?: string }; tabToken?: string };
    };
    if (loginRes.status !== 200 || !loginJson.ok || !loginJson.data?.tabToken) {
      throw new Error(`Live Supabase login failed: ${JSON.stringify(loginJson)}`);
    }

    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    const match = setCookie.match(/(__Host-ap_session=[^;]+)/);
    if (!match) {
      throw new Error(`Missing __Host-ap_session cookie in production response: ${setCookie}`);
    }
    if (setCookie.includes('Max-Age=') || setCookie.includes('Expires=')) {
      throw new Error(`Expected session-only cookie without Max-Age/Expires, got: ${setCookie}`);
    }
    const cookie = match[1]!;
    const tabToken = loginJson.data.tabToken;

    // Verify cookie WITHOUT matching tab token header is rejected (401) on protected API
    const missingTabApiRes = await fetch(`${baseUrl}/api/v1/employees`, {
      headers: { Cookie: cookie },
    });
    if (missingTabApiRes.status !== 401) {
      throw new Error(
        `Expected 401 when cookie lacks x-bhawani-tab header, got ${missingTabApiRes.status}`,
      );
    }

    const authHeaders = { Cookie: cookie, 'x-bhawani-tab': tabToken };
    const [empRes, analyticsRes, runsRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/employees`, { headers: authHeaders }),
      fetch(`${baseUrl}/api/v1/analytics`, { headers: authHeaders }),
      fetch(`${baseUrl}/api/v1/payroll/runs`, { headers: authHeaders }),
    ]);

    const empJson = (await empRes.json()) as { data?: unknown[] | { items?: unknown[] } };
    const analyticsJson = (await analyticsRes.json()) as { data?: Record<string, unknown> };
    const runsJson = (await runsRes.json()) as { data?: unknown[] | { items?: unknown[] } };

    const empList = Array.isArray(empJson.data) ? empJson.data : empJson.data?.items;
    const runList = Array.isArray(runsJson.data) ? runsJson.data : runsJson.data?.items;

    if (empRes.status !== 200 || !Array.isArray(empList)) {
      throw new Error(`Employees endpoint unexpected: ${JSON.stringify(empJson)}`);
    }
    if (analyticsRes.status !== 200 || !analyticsJson.data) {
      throw new Error(`Analytics endpoint unexpected: ${analyticsRes.status}`);
    }
    if (runsRes.status !== 200 || !Array.isArray(runList)) {
      throw new Error(`Payroll runs endpoint unexpected: ${JSON.stringify(runsJson)}`);
    }

    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (logoutRes.status !== 200) {
      throw new Error(`Logout failed with status ${logoutRes.status}`);
    }
    const logoutSetCookie = logoutRes.headers.get('set-cookie') ?? '';
    if (!logoutSetCookie.includes('__Host-ap_session=') || !logoutSetCookie.includes('Secure') || !logoutSetCookie.includes('Max-Age=0')) {
      throw new Error(`Logout did not clear __Host-ap_session cleanly: ${logoutSetCookie}`);
    }

    // Verify stale cookie does not cause redirect loop on /login
    const staleLoginRes = await fetch(`${baseUrl}/login`, {
      headers: { Cookie: cookie },
      redirect: 'manual',
    });
    if (staleLoginRes.status !== 200) {
      throw new Error(`Expected /login with revoked cookie to return 200, got ${staleLoginRes.status}`);
    }

    console.log(
      JSON.stringify(
        {
          liveProdHttpVerified: true,
          actorRole: loginJson.data?.actor?.role,
          organisation: loginJson.data?.actor?.organisationName,
          employeesReturned: empList?.length,
          payrollRunsReturned: runList?.length,
          demoCardsHiddenInProd: true,
        },
        null,
        2,
      ),
    );
  } catch (err) {
    if (stderrLines.length > 0) {
      console.error('Server stderr tail:\n' + stderrLines.join(''));
    }
    throw err;
  } finally {
    await stopServer(srv.pid);
  }
}

main().catch((err) => {
  console.error('Production HTTP verification FAILED:', err);
  process.exit(1);
});
