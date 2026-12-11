import 'server-only';
import { and, eq } from 'drizzle-orm';
import { getDb, type Transaction } from '@/platform/db/client';
import { enqueue } from '@/platform/jobs';
import { getSetting } from '@/platform/settings';
import { EVENTS, type Channel, type EventCode, type EventDefinition } from '../domain/events';
import { notifications, notificationTemplates } from '../infra/schema';

export interface NotifyInput {
  event: EventCode;
  to: { email?: string | null; phone?: string | null; customerId?: string | null };
  data: Record<string, string>;
  /** Identifiant stable de l'occurrence : la même clé n'est jamais envoyée deux fois (§17.4). */
  dedupeKey: string;
  channels?: Channel[];
}

/** Les comptes créés sans e-mail portent une adresse technique qui ne doit jamais recevoir de message. */
export const isDeliverable = (email?: string | null): email is string => !!email && !email.endsWith('.invalid');

/**
 * Crée les notifications d'un événement et leurs tâches d'envoi DANS la transaction métier :
 * si l'opération est annulée, rien n'est envoyé.
 */
export async function notify(tx: Transaction, input: NotifyInput): Promise<void> {
  const definition: EventDefinition = EVENTS[input.event];
  const targets: [Channel, string | null | undefined][] = [
    ['email', definition.email && isDeliverable(input.to.email) ? input.to.email : null],
    ['sms', definition.sms ? input.to.phone : null],
  ];

  for (const [channel, recipient] of targets) {
    if (!recipient || (input.channels && !input.channels.includes(channel))) continue;
    if (definition.category !== 'security') {
      const enabled = await getSetting(channel === 'email' ? 'notifications.email_enabled' : 'notifications.sms_enabled', tx);
      if (!enabled) continue;
      const [override] = await tx
        .select({ isActive: notificationTemplates.isActive })
        .from(notificationTemplates)
        .where(and(eq(notificationTemplates.eventCode, input.event), eq(notificationTemplates.channel, channel)));
      if (override && !override.isActive) continue;
    }

    const [row] = await tx
      .insert(notifications)
      .values({
        eventCode: input.event,
        category: definition.category,
        channel,
        recipient,
        customerId: input.to.customerId ?? null,
        payload: input.data,
        dedupeKey: `${input.event}:${input.dedupeKey}:${channel}`,
      })
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning({ id: notifications.id });
    if (row) await enqueue('notifications.send', { notificationId: row.id }, { tx });
  }
}

/** Variante hors transaction, pour les événements isolés (codes de sécurité). */
export const notifyNow = (input: NotifyInput) => getDb().transaction((tx) => notify(tx, input));
