import { getContainer } from '@infra/container';
import {
  binaryResponse,
  errorResponse,
  getRequestId,
  requirePermission,
} from '@/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const { ctx } = await requirePermission('backup:export', { requestId, request });
    const snapshot = await getContainer().services.reporting.exportOrganisationBackupSnapshot(ctx);
    return binaryResponse(
      snapshot.bytes,
      'application/json; charset=utf-8',
      snapshot.filename,
      requestId,
      {
        'X-Backup-Checksum-Sha256': snapshot.checksumSha256,
      },
    );
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
