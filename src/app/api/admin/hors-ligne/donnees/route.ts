import { getActor } from '@/modules/identity/session';
import { getOfflineSnapshot } from '@/modules/offline';
import { AppError, toAppError } from '@/platform/errors';
import { logger } from '@/platform/logger';

/** Copie des données de travail pour l'appareil (chiffrée par le navigateur avant d'être conservée). */
export async function GET() {
  try {
    return Response.json(await getOfflineSnapshot(await getActor()), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (!(error instanceof AppError)) logger.error('Copie hors ligne impossible', { error });
    const { httpStatus, message } = toAppError(error);
    return Response.json({ message }, { status: httpStatus });
  }
}
