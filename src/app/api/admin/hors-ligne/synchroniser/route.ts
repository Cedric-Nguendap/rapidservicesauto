import { z } from 'zod';
import { getActor } from '@/modules/identity/session';
import { syncOperations } from '@/modules/offline';
import { AppError, toAppError } from '@/platform/errors';
import { logger } from '@/platform/logger';

const bodySchema = z.object({
  /** Compte qui a saisi les opérations : il doit être celui de la session. */
  userId: z.uuid(),
  operations: z.array(z.object({ id: z.uuid(), type: z.string().max(40), payload: z.unknown(), performedAt: z.coerce.date() })).min(1).max(50),
});

/** Reçoit les opérations saisies hors ligne. Renvoyer les mêmes est sans effet. */
export async function POST(request: Request) {
  try {
    // Le type JSON impose une requête préalable entre sites : un autre site ne peut pas l'envoyer avec la session.
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw new AppError('VALIDATION_FAILED', 'Format attendu : JSON.');
    const actor = await getActor();
    if (actor.type !== 'user') throw new AppError('UNAUTHENTICATED', 'Votre session a expiré. Reconnectez-vous pour envoyer vos saisies.');
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AppError('VALIDATION_FAILED', 'Envoi illisible.');
    if (body.data.userId !== actor.userId) {
      throw new AppError('CONFLICT', 'Une autre personne est connectée. Reconnectez-vous avec le compte qui a fait ces saisies.');
    }
    return Response.json({ results: await syncOperations(actor, body.data.operations) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (!(error instanceof AppError)) logger.error('Synchronisation hors ligne impossible', { error });
    const { httpStatus, message } = toAppError(error);
    return Response.json({ message }, { status: httpStatus });
  }
}
