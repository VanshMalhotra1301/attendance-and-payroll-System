import { NotificationQuerySchema } from '@shared/contracts';
import { getContainer } from '@infra/container';
import { errorResponse, getRequestId, okResponse, requireAuthenticatedUser } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requireAuthenticatedUser({ requestId, request });
    const { searchParams } = new URL(request.url);
    const query = NotificationQuerySchema.parse({
      unreadOnly: searchParams.get('unreadOnly') ?? undefined,
      templateKey: searchParams.get('templateKey') ?? undefined,
    });
    const feed = await getContainer().services.notification.listMyNotifications(ctx, query);
    return okResponse(feed, requestId);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
