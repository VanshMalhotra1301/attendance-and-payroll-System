import { randomUUID } from 'node:crypto';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import type { ActorSessionDto } from '@shared/contracts';
import {
  AppError,
  authorizeAnyPermission,
  authorizePermission,
  hasPermission,
  type OrgContext,
  type PermissionCapability,
} from '@shared/kernel';
import { isManagementRole } from '@shared/security/permissions';
import { getRuntimeConfig } from '@infra/config/runtime';
import { getAppContainer, type AppContainer } from '@infra/container';

import { TAB_TOKEN_HEADER } from '@/lib/tab-session';

export interface AuthGuardOptions {
  readonly request?: Request;
  readonly rawToken?: string;
  readonly tabToken?: string;
  readonly container?: AppContainer;
  readonly requestId?: string;
}

export interface AuthenticatedPrincipal {
  readonly actor: ActorSessionDto;
  readonly context: OrgContext;
  readonly ctx: OrgContext;
  readonly userId: string;
  readonly sessionId: string;
  readonly rawToken: string;
}

function parseCookieHeader(cookieHeader: string | null, cookieName: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === cookieName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export function extractRequestIp(request?: Request, headerMap?: Headers): string | null {
  const source = request?.headers ?? headerMap;
  if (!source) return null;
  const forwarded = source.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return source.get('x-real-ip')?.trim() ?? null;
}

async function resolveSessionTokenAndIp(
  options?: AuthGuardOptions,
): Promise<{
  rawToken: string | undefined;
  tabToken: string | null;
  requireTabToken: boolean;
  ipAddress: string | null;
  requestId: string;
}> {
  const config = getRuntimeConfig();
  if (options && 'rawToken' in options) {
    return {
      rawToken: options.rawToken,
      tabToken: options.tabToken ?? null,
      requireTabToken: 'tabToken' in options,
      ipAddress: options.request ? extractRequestIp(options.request) : null,
      requestId:
        options.requestId ?? options.request?.headers.get('x-request-id') ?? randomUUID(),
    };
  }
  if (options?.request) {
    const rawToken = parseCookieHeader(
      options.request.headers.get('cookie'),
      config.sessionCookieName,
    );
    const tabToken = options.request.headers.get(TAB_TOKEN_HEADER);
    const requestId = options.requestId ?? options.request.headers.get('x-request-id') ?? randomUUID();
    const ipAddress = extractRequestIp(options.request);
    return { rawToken, tabToken, requireTabToken: true, ipAddress, requestId };
  }

  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  const rawToken = cookieStore.get(config.sessionCookieName)?.value;
  const tabToken = headerList.get(TAB_TOKEN_HEADER);
  const requestId = options?.requestId ?? headerList.get('x-request-id') ?? randomUUID();
  const ipAddress = extractRequestIp(undefined, headerList);
  return { rawToken, tabToken, requireTabToken: true, ipAddress, requestId };
}

const resolveSessionFromCookiesCached = cache(
  async (): Promise<AuthenticatedPrincipal | null> => {
    const config = getRuntimeConfig();
    const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
    const rawToken = cookieStore.get(config.sessionCookieName)?.value;
    const tabToken = headerList.get(TAB_TOKEN_HEADER);
    if (!rawToken || !tabToken) return null;

    const requestId = headerList.get('x-request-id') ?? randomUUID();
    const ipAddress = extractRequestIp(undefined, headerList);
    const container = getAppContainer();
    const resolved = await container.services.auth.resolveSessionContext(
      rawToken,
      requestId,
      ipAddress,
      { tabToken, requireTabToken: true },
    );
    if (!resolved) return null;

    return {
      actor: resolved.actor,
      context: resolved.context,
      ctx: resolved.context,
      userId: resolved.actor.userId,
      sessionId: resolved.sessionId,
      rawToken,
    };
  },
);

export const hasActiveCookieSessionForTabGate = cache(async (): Promise<boolean> => {
  const config = getRuntimeConfig();
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(config.sessionCookieName)?.value;
  if (!rawToken) return false;
  return getAppContainer().services.auth.hasActiveCookieSessionForGate(rawToken);
});

export async function getOptionalAuthenticatedUser(
  options?: AuthGuardOptions,
): Promise<AuthenticatedPrincipal | null> {
  if (!options) {
    return resolveSessionFromCookiesCached();
  }

  const { rawToken, tabToken, requireTabToken, ipAddress, requestId } =
    await resolveSessionTokenAndIp(options);
  if (!rawToken) return null;

  const container = options.container ?? getAppContainer();
  const resolved = await container.services.auth.resolveSessionContext(
    rawToken,
    requestId,
    ipAddress,
    { tabToken, requireTabToken },
  );
  if (!resolved) return null;

  return {
    actor: resolved.actor,
    context: resolved.context,
    ctx: resolved.context,
    userId: resolved.actor.userId,
    sessionId: resolved.sessionId,
    rawToken,
  };
}

function assertPasswordChangeSatisfied(
  principal: AuthenticatedPrincipal,
  options?: AuthGuardOptions,
): void {
  if (!principal.actor.mustChangePassword) return;
  const reqUrl = options?.request?.url ?? '';
  if (reqUrl.includes('/api/v1/auth/')) return;
  throw new AppError(
    'FORBIDDEN',
    'PASSWORD_CHANGE_REQUIRED: Update your temporary password before performing this action.',
  );
}

export async function requireAuthenticatedUser(
  options?: AuthGuardOptions,
): Promise<AuthenticatedPrincipal> {
  const principal = await getOptionalAuthenticatedUser(options);
  if (!principal) {
    throw new AppError('UNAUTHORIZED', 'Authentication required. Please sign in.');
  }
  assertPasswordChangeSatisfied(principal, options);
  return principal;
}

export async function requireManagementAccess(
  options?: AuthGuardOptions,
): Promise<AuthenticatedPrincipal> {
  const principal = await requireAuthenticatedUser(options);
  if (!isManagementRole(principal.context.role)) {
    throw new AppError(
      'FORBIDDEN',
      'Management portal access requires Owner or Admin role.',
    );
  }
  return principal;
}

export async function requirePermission(
  capability: PermissionCapability,
  options?: AuthGuardOptions,
  message?: string,
): Promise<AuthenticatedPrincipal> {
  const principal = await requireAuthenticatedUser(options);
  authorizePermission(principal.context, capability, message);
  return principal;
}

export async function requireAnyPermission(
  capabilities: readonly PermissionCapability[],
  options?: AuthGuardOptions,
  message?: string,
): Promise<AuthenticatedPrincipal> {
  const principal = await requireAuthenticatedUser(options);
  authorizeAnyPermission(principal.context, capabilities, message);
  return principal;
}

export async function requireEmployeeAccess(
  options?: AuthGuardOptions & {
    readonly targetEmployeeId?: string;
    readonly managerReadPermission?: PermissionCapability;
  },
): Promise<AuthenticatedPrincipal & { readonly targetEmployeeId: string | null }> {
  const principal = await requireAuthenticatedUser(options);
  const managerPerm = options?.managerReadPermission ?? 'employee:read_all';
  const canReadAll = hasPermission(principal.context, managerPerm);

  if (options?.targetEmployeeId) {
    if (!canReadAll && principal.context.employeeId !== options.targetEmployeeId) {
      throw new AppError(
        'FORBIDDEN',
        'Access denied: you may only view or act on your own employee record.',
      );
    }
    return {
      ...principal,
      targetEmployeeId: options.targetEmployeeId,
    };
  }

  if (!canReadAll && !principal.context.employeeId) {
    throw new AppError(
      'FORBIDDEN',
      'Your user account is not linked to a Bhawani Auto Parts employee profile.',
    );
  }

  return {
    ...principal,
    targetEmployeeId: principal.context.employeeId,
  };
}
