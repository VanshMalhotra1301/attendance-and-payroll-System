import { ConfirmPasswordResetSchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const body = await parseJsonBody(request, ConfirmPasswordResetSchema);
    const result = await getContainer().services.auth.confirmPasswordReset(
      body.token,
      body.newPassword,
      requestId,
    );
    return okResponse(result, requestId, 200);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
