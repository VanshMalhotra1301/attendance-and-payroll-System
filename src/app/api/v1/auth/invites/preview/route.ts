import { AppError } from '@shared/kernel';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token')?.trim();
    if (!token || token.length < 16) {
      throw new AppError('VALIDATION_ERROR', 'A valid invite token query parameter is required.');
    }
    const preview = await getContainer().services.auth.previewInvite(token);
    return okResponse(preview, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
