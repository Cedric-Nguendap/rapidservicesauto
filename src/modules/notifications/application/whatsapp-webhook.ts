import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isSignedByNufiSend } from '@/integrations/whatsapp';
import { getDb } from '@/platform/db/client';
import { getIntegration } from '@/platform/integrations';
import { enqueue } from '@/platform/jobs';
import { notificationAttempts, notifications } from '../infra/schema';
import { abandonWhatsApp } from './whatsapp-send';

const eventSchema = z.object({
  type: z.string(),
  data: z.object({ reference: z.string().nullish(), error: z.unknown().optional(), timestamp: z.string().nullish() }).loose().nullish(),
});
/** Référence de nos envois : « <notification>:<essai> ». */
const REFERENCE = /^([0-9a-f]{8}-[0-9a-f-]{27}):\d+$/;

/**
 * Événement NufiSend : livraison, lecture, échec, statut d'un modèle. Seul un corps signé est pris en compte.
 * Les événements peuvent arriver en double ou dans le désordre : chaque effet est sans conséquence s'il est répété.
 */
export async function handleWhatsAppWebhook(rawBody: string, signature: string | null): Promise<'ok' | 'unauthorized' | 'invalid'> {
  const config = await getIntegration('whatsapp');
  if (config.driver !== 'nufisend' || !config.webhookSecret || !isSignedByNufiSend(rawBody, signature, config.webhookSecret)) return 'unauthorized';
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return 'invalid';
  }
  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) return 'invalid';
  const { type, data } = parsed.data;

  if (type === 'template.status') {
    // Le statut est relu par l'API, en tâche de fond : la réponse doit partir en moins de 10 secondes.
    await enqueue('whatsapp.refresh_templates', { force: true });
    return 'ok';
  }
  const id = REFERENCE.exec(data?.reference ?? '')?.[1];
  if (!id) return 'ok';
  // Un événement d'un ancien essai ne doit pas toucher un message relancé depuis.
  const mine = and(eq(notifications.id, id), eq(notifications.channel, 'whatsapp'), sql`${notifications.providerState}->>'key' = ${data!.reference}`);
  const time = new Date(data!.timestamp ?? Date.now());
  const at = Number.isNaN(time.getTime()) ? new Date() : time;

  const db = getDb();
  if (type === 'message.delivered') {
    await db.update(notifications).set({ deliveredAt: at }).where(and(mine, isNull(notifications.deliveredAt)));
  } else if (type === 'message.read') {
    await db.update(notifications).set({ readAt: at, deliveredAt: sql`coalesce(${notifications.deliveredAt}, ${at.toISOString()}::timestamptz)` }).where(and(mine, isNull(notifications.readAt)));
  } else if (type === 'message.failed') {
    const [row] = await db.select({ id: notifications.id }).from(notifications).where(mine);
    const reason = typeof data!.error === 'string' && data!.error ? data!.error : 'Message non remis par WhatsApp.';
    if (row && (await abandonWhatsApp(id, reason, ['sending', 'sent']))) {
      await db.insert(notificationAttempts).values({ notificationId: id, providerCode: 'nufisend', attemptNumber: 0, ok: false, error: reason.slice(0, 500) });
    }
  }
  return 'ok';
}
