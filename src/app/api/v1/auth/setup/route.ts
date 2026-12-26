import { timingSafeEqual } from 'node:crypto';
import { BootstrapOwnerRequestSchema } from '@shared/contracts';
import { AppError } from '@shared/kernel';
import { getContainer } from '@infra/container';
import {
  enforceApiRateLimit,
  errorResponse,
  extractClientKey,
  getRequestId,
  okResponse,
  parseJsonBody,
  RATE_LIMIT_POLICIES,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const status = await getContainer().services.auth.getBootstrapStatus();
    const setupSecretConfigured = Boolean(process.env.BOOTSTRAP_OWNER_SETUP_SECRET);
    const setupUiAllowed =
      !status.ownerInitialized &&
      (process.env.NODE_ENV !== 'production' ||
        (process.env.ENABLE_OWNER_SETUP_UI === 'true' && setupSecretConfigured));

    return okResponse(
      {
        ...status,
        setupUiAllowed,
        requiresSetupSecret: setupSecretConfigured,
      },
      requestId,
    );
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const rateHeaders = enforceApiRateLimit(
      request,
      RATE_LIMIT_POLICIES.authBootstrap,
      extractClientKey(request),
    );
    const body = await parseJsonBody(request, BootstrapOwnerRequestSchema);
    const expectedSecret = process.env.BOOTSTRAP_OWNER_SETUP_SECRET;
    if (process.env.NODE_ENV === 'production' && (!expectedSecret || process.env.ENABLE_OWNER_SETUP_UI !== 'true')) {
      throw new AppError(
        'FORBIDDEN',
        'Public web bootstrap is disabled in production. Run the protected server bootstrap CLI command instead.',
      );
    }
    if (expectedSecret) {
      const a = Buffer.from(body.setupSecret ?? '', 'utf8');
      const b = Buffer.from(expectedSecret, 'utf8');
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new AppError('FORBIDDEN', 'Invalid initial setup authorization token.');
      }
    }

    const res = await getContainer().services.auth.bootstrapInitialOwner(body, {
      ipAddress: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip'),
      requestId,
      appUrl: process.env.APP_URL,
    });
    return okResponse(res, requestId, 201, undefined, rateHeaders);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
