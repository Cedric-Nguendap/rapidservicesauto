import { z } from 'zod';
import { getActor } from '@/modules/identity/session';
import { markAlertsRead } from '@/platform/alerts';
import { getEnv } from '@/platform/config/env';

const body = z.object({ upTo: z.uuid() });

/** Marque les alertes comme lues jusqu'à l'identifiant donné inclus. */
export async function POST(request: Request) {
  // Requête du back-office uniquement (pas d'appel depuis un autre site).
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(getEnv().APP_URL).origin && origin !== new URL(request.url).origin) return new Response('Origine refusée', { status: 403 });
  const actor = await getActor();
  if (!actor.isStaff) return new Response('Accès refusé', { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response('Données invalides', { status: 400 });
  await markAlertsRead(actor, parsed.data.upTo);
  return new Response(null, { status: 204 });
}
