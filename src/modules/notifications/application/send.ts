import 'server-only';
import { and, count, eq, inArray } from 'drizzle-orm';
import { getEmailProvider } from '@/integrations/email';
import { getSmsProvider } from '@/integrations/sms';
import { getDb } from '@/platform/db/client';
import { logger } from '@/platform/logger';
import { EVENTS, isEventCode, type Channel, type EventDefinition } from '../domain/events';
import { emailHtml, renderTemplate } from '../domain/render';
import { notificationAttempts, notifications, notificationTemplates } from '../infra/schema';
import { deliverWhatsApp } from './whatsapp-send';

/** Vérification du consentement marketing, fournie par le module customers au démarrage du worker. */
type ConsentCheck = (customerId: string, channel: Channel) => Promise<boolean>;
let hasMarketingConsent: ConsentCheck = async () => false;
export const registerConsentCheck = (check: ConsentCheck) => {
  hasMarketingConsent = check;
};

/**
 * Envoie une notification. Idempotent : seule une notification non envoyée est traitée.
 * En cas d'échec, l'erreur est journalisée puis relancée pour que pg-boss réessaie.
 */
export async function sendNotification(notificationId: string): Promise<void> {
  const db = getDb();
  const [row] = await db
    .update(notifications)
    .set({ status: 'sending' })
    .where(and(eq(notifications.id, notificationId), inArray(notifications.status, ['queued', 'failed', 'sending'])))
    .returning();
  if (!row || !isEventCode(row.eventCode)) return;

  if (row.category === 'marketing' && !(row.customerId && (await hasMarketingConsent(row.customerId, row.channel)))) {
    await db
      .update(notifications)
      .set({ status: 'skipped', skipReason: 'consentement marketing absent' })
      .where(eq(notifications.id, row.id));
    return;
  }

  if (row.channel === 'whatsapp') return deliverWhatsApp(row);

  const definition: EventDefinition = EVENTS[row.eventCode];
  const [override] = await db
    .select()
    .from(notificationTemplates)
    .where(and(eq(notificationTemplates.eventCode, row.eventCode), eq(notificationTemplates.channel, row.channel)));

  const email = row.channel === 'email' ? await getEmailProvider() : null;
  const sms = row.channel === 'sms' ? await getSmsProvider() : null;
  const provider = (email ?? sms)!;
  if (provider.code === 'off') {
    // Service non configuré (production) : rien à réessayer, la raison est visible dans Administration › Notifications.
    await db.update(notifications).set({ status: 'skipped', skipReason: `${row.channel === 'email' ? 'E-mails' : 'SMS'} non configurés (Paramètres › Intégrations)` })
      .where(eq(notifications.id, row.id));
    return;
  }
  const [previous] = await db
    .select({ n: count() })
    .from(notificationAttempts)
    .where(eq(notificationAttempts.notificationId, row.id));
  const attempt = { notificationId: row.id, providerCode: provider.code, attemptNumber: (previous?.n ?? 0) + 1 };

  try {
    let result: { providerMessageId: string };
    if (row.channel === 'email') {
      const subject = renderTemplate(override?.subject ?? definition.email!.subject, row.payload).replace(/[\r\n]+/g, ' ');
      const text = renderTemplate(override?.body ?? definition.email!.body, row.payload);
      result = await email!.send({ to: row.recipient, subject, text, html: emailHtml(subject, text) });
    } else {
      const body = renderTemplate(override?.body ?? definition.sms!, row.payload);
      result = await sms!.send({ to: row.recipient, body });
    }
    await db.insert(notificationAttempts).values({ ...attempt, ok: true, providerMessageId: result.providerMessageId });
    // Les codes et liens de sécurité ne sont pas conservés une fois envoyés.
    await db
      .update(notifications)
      .set({ status: 'sent', sentAt: new Date(), ...(row.category === 'security' ? { payload: {} } : {}) })
      .where(eq(notifications.id, row.id));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.insert(notificationAttempts).values({ ...attempt, ok: false, error: message.slice(0, 500) });
    await db.update(notifications).set({ status: 'failed' }).where(eq(notifications.id, row.id));
    logger.warn('Envoi de notification en échec', { notificationId: row.id, channel: row.channel, reason: message });
    throw error;
  }
}
