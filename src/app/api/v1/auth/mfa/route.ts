import { z } from 'zod';
import { MfaDisableSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
  requireAuthenticatedUser,
} from '@/server/http';

export const runtime = 'nodejs';

const MfaActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('BEGIN') }),
  z.object({ action: z.literal('CONFIRM'), code: z.string().trim().min(6).max(12) }),
  z.object({
    action: z.literal('REGENERATE_RECOVERY'),
    currentPassword: z.string().min(1).max(128),
  }),
]);

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const status = await getContainer().services.auth.getMfaStatus(session.ctx);
    return okResponse(status, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.authMfaVerify,
      session.userId,
    );
    const body = await parseJsonBody(request, MfaActionSchema);
    const auth = getContainer().services.auth;

    if (body.action === 'BEGIN') {
      const setup = await auth.beginMfaSetup(session.ctx);
      return okResponse(setup, requestId, 200, undefined, rateHeaders);
    }
    if (body.action === 'CONFIRM') {
      const res = await auth.confirmMfaSetup(session.ctx, { code: body.code });
      return okResponse(res, requestId, 200, undefined, rateHeaders);
    }
    const regen = await auth.regenerateMfaRecoveryCodes(session.ctx, {
      currentPassword: body.currentPassword,
    });
    return okResponse(regen, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function DELETE(request: Request) {
  const requestId = getRequestId(request);
  try {
    const session = await requireAuthenticatedUser({ requestId, request });
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.apiMutation,
      session.userId,
    );
    const body = await parseJsonBody(request, MfaDisableSchema);
    const res = await getContainer().services.auth.disableMfa(session.ctx, body);
    return okResponse(res, requestId, 200, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
