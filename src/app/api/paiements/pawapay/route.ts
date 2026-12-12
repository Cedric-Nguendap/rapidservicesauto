import { handleProviderCallback } from '@/modules/sales';
import { logger } from '@/platform/logger';

/**
 * Callback PawaPay (dépôts et remboursements). Ne valide rien par lui-même : le statut est relu
 * par l'API avant toute mise à jour. Répond 200 dès que l'événement est enregistré.
 */
export async function POST(request: Request): Promise<Response> {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ error: 'Corps invalide' }, { status: 400 });
  try {
    await handleProviderCallback(body);
  } catch (error) {
    // Les vérifications planifiées rattraperont : on évite que PawaPay renvoie en boucle.
    logger.error('Callback PawaPay non traité', { error: (error as Error).message });
  }
  return Response.json({ received: true });
}
