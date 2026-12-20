import 'server-only';
import { and, eq } from 'drizzle-orm';
import { getDb, type Transaction } from '@/platform/db/client';
import { enqueue } from '@/platform/jobs';
import { getSetting } from '@/platform/settings';
import { EVENTS, type Channel, type EventCode, type EventDefinition } from '../domain/events';
import { hasWhatsApp, type AttachmentKind } from '../domain/whatsapp';
import { notifications, notificationTemplates, whatsappBindings, whatsappTemplates } from '../infra/schema';

export interface NotifyInput {
  event: EventCode;
  to: { email?: string | null; phone?: string | null; customerId?: string | null };
  data: Record<string, string>;
  /** Identifiant stable de l'occurrence : la même clé n'est jamais envoyée deux fois (§17.4). */
  dedupeKey: string;
  channels?: Channel[];
  /** Document joint au message WhatsApp, si un modèle avec fichier est approuvé. */
  attachment?: { kind: AttachmentKind; id: string };
}

/** Les comptes créés sans e-mail portent une adresse technique qui ne doit jamais recevoir de message. */
export const isDeliverable = (email?: string | null): email is string => !!email && !email.endsWith('.invalid');

const ENABLED_SETTING = { email: 'notifications.email_enabled', sms: 'notifications.sms_enabled', whatsapp: 'notifications.whatsapp_enabled' } as const;

/** Canal ouvert pour cet événement (réglage général, puis choix par événement). La sécurité passe toujours. */
async function isOpen(tx: Transaction, event: EventCode, definition: EventDefinition, channel: Channel): Promise<boolean> {
  if (definition.category === 'security') return true;
  if (!(await getSetting(ENABLED_SETTING[channel], tx))) return false;
  const [override] = await tx
    .select({ isActive: notificationTemplates.isActive })
    .from(notificationTemplates)
    .where(and(eq(notificationTemplates.eventCode, event), eq(notificationTemplates.channel, channel)));
  return override?.isActive ?? true;
}

/** Au moins un modèle approuvé par Meta est associé à l'événement. */
async function hasApprovedTemplate(tx: Transaction, event: EventCode): Promise<boolean> {
  const rows = await tx
    .select({ id: whatsappBindings.id })
    .from(whatsappBindings)
    .innerJoin(whatsappTemplates, eq(whatsappTemplates.id, whatsappBindings.templateId))
    .where(and(eq(whatsappBindings.eventCode, event), eq(whatsappTemplates.status, 'APPROVED')))
    .limit(1);
  return rows.length > 0;
}

/**
 * Crée les notifications d'un événement et leurs tâches d'envoi DANS la transaction métier :
 * si l'opération est annulée, rien n'est envoyé.
 * WhatsApp remplace le SMS quand un modèle approuvé existe ; le SMS ne part alors qu'en cas d'échec,
 * sauf si l'on a choisi d'envoyer les deux.
 */
export async function notify(tx: Transaction, input: NotifyInput): Promise<void> {
  const definition: EventDefinition = EVENTS[input.event];
  const wants = (channel: Channel) => !input.channels || input.channels.includes(channel);
  const { email: address, phone } = input.to;

  const email = definition.email && isDeliverable(address) && wants('email') && (await isOpen(tx, input.event, definition, 'email')) ? address : null;
  const sms = definition.sms && phone && wants('sms') && (await isOpen(tx, input.event, definition, 'sms')) ? phone : null;
  const whatsapp = hasWhatsApp(input.event) && phone && wants('whatsapp')
    && (await isOpen(tx, input.event, definition, 'whatsapp')) && (await hasApprovedTemplate(tx, input.event)) ? phone : null;
  const keepSms = !whatsapp || (await getSetting('notifications.whatsapp_keep_sms', tx)) === true;

  const targets: [Channel, string | null][] = [['email', email], ['whatsapp', whatsapp], ['sms', keepSms ? sms : null]];
  for (const [channel, recipient] of targets) {
    if (!recipient) continue;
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
        ...(channel === 'whatsapp' ? { attachment: input.attachment ?? null, smsFallback: !!sms && !keepSms } : {}),
      })
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning({ id: notifications.id });
    if (row) await enqueue('notifications.send', { notificationId: row.id }, { tx });
  }
}

/** Variante hors transaction, pour les événements isolés (codes de sécurité). */
export const notifyNow = (input: NotifyInput) => getDb().transaction((tx) => notify(tx, input));
