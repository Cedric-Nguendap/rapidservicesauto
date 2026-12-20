import 'server-only';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { getWhatsAppProvider, WhatsAppProviderError } from '@/integrations/whatsapp';
import { getDb } from '@/platform/db/client';
import { enqueue } from '@/platform/jobs';
import { logger } from '@/platform/logger';
import { EVENTS, type EventCode } from '../domain/events';
import { cleanValue, MAX_BODY, urlSuffix } from '../domain/whatsapp';
import { notificationAttempts, notifications, whatsappBindings, whatsappTemplates } from '../infra/schema';

type Notification = typeof notifications.$inferSelect;
type Status = Notification['status'];

/** Génération des documents joints, fournie par les modules métier au démarrage du worker. */
type AttachmentRenderer = (attachment: NonNullable<Notification['attachment']>) => Promise<{ filename: string; pdf: Buffer } | null>;
let renderAttachment: AttachmentRenderer = async () => null;
export const registerAttachmentRenderer = (renderer: AttachmentRenderer) => {
  renderAttachment = renderer;
};

/** Au-delà, le client attend depuis trop longtemps : le SMS prend le relais. */
const MAX_ATTEMPTS = 3;

/**
 * Abandonne l'envoi WhatsApp. Si le SMS avait été remplacé, il part maintenant (une seule fois, même clé que
 * l'envoi SMS habituel). Sans effet si le message a déjà été livré ou déjà abandonné.
 */
export async function abandonWhatsApp(id: string, reason: string, from: Status[]): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.id, id), eq(notifications.channel, 'whatsapp'), inArray(notifications.status, from), isNull(notifications.deliveredAt)))
      .for('update');
    if (!row) return false;
    await tx
      .update(notifications)
      .set(row.smsFallback ? { status: 'skipped', skipReason: `SMS envoyé à la place. ${reason}`.slice(0, 500) } : { status: 'failed' })
      .where(eq(notifications.id, id));
    if (row.smsFallback) {
      const [sms] = await tx
        .insert(notifications)
        .values({
          eventCode: row.eventCode, category: row.category, channel: 'sms', recipient: row.recipient, customerId: row.customerId, payload: row.payload,
          dedupeKey: row.dedupeKey.replace(/:whatsapp$/, ':sms'),
        })
        .onConflictDoNothing({ target: notifications.dedupeKey })
        .returning({ id: notifications.id });
      if (sms) await enqueue('notifications.send', { notificationId: sms.id }, { tx });
    }
    return true;
  });
}

/** Modèles approuvés de l'événement. Avec un document, celui qui l'accepte passe d'abord. */
async function approvedTemplates(event: string) {
  const rows = await getDb()
    .select({ binding: whatsappBindings, template: whatsappTemplates })
    .from(whatsappBindings)
    .innerJoin(whatsappTemplates, eq(whatsappTemplates.id, whatsappBindings.templateId))
    .where(and(eq(whatsappBindings.eventCode, event), eq(whatsappTemplates.status, 'APPROVED')));
  return { withFile: rows.find((r) => r.binding.withFile), plain: rows.find((r) => !r.binding.withFile) };
}

/** Contenu impossible à envoyer par WhatsApp : inutile de réessayer. */
class UnsendableError extends Error {}

/**
 * Envoie une notification WhatsApp déjà réservée (statut « sending »). Refus définitif : relais par SMS.
 * Incident passager : l'erreur est relancée pour que la tâche soit réessayée.
 */
export async function deliverWhatsApp(row: Notification): Promise<void> {
  const db = getDb();
  const provider = await getWhatsAppProvider();
  if (!provider) {
    if (row.smsFallback) await abandonWhatsApp(row.id, 'WhatsApp non configuré.', ['sending']);
    else await db.update(notifications).set({ status: 'skipped', skipReason: 'WhatsApp non configuré (Paramètres › Intégrations)' }).where(eq(notifications.id, row.id));
    return;
  }
  const [previous] = await db.select({ n: count() }).from(notificationAttempts).where(eq(notificationAttempts.notificationId, row.id));
  const attempt = { notificationId: row.id, providerCode: provider.code, attemptNumber: (previous?.n ?? 0) + 1 };
  // La clé ne change pas d'un essai automatique à l'autre : le fournisseur n'envoie qu'une fois.
  const state = row.providerState ?? { key: `${row.id}:${attempt.attemptNumber}` };

  try {
    const { withFile, plain } = await approvedTemplates(row.eventCode);
    let fileId = state.fileId ?? null;
    if (row.attachment && withFile && !fileId) {
      const document = await renderAttachment(row.attachment);
      if (document) fileId = await provider.uploadFile({ filename: document.filename, content: document.pdf, mimeType: 'application/pdf' });
    }
    const chosen = fileId ? withFile : plain;
    if (!chosen) throw new UnsendableError('Aucun modèle WhatsApp approuvé pour ce message.');
    await db.update(notifications).set({ providerState: { key: state.key, ...(fileId ? { fileId } : {}) } }).where(eq(notifications.id, row.id));

    const { binding, template } = chosen;
    const variables = binding.variables.map((name) => cleanValue(row.payload[name]));
    if (template.body.length + variables.join('').length > MAX_BODY) throw new UnsendableError('Message trop long pour WhatsApp.');
    const button = template.buttons.find((b) => b.type === 'URL' && b.url?.includes('{{1}}'));
    const urlVariable = button ? urlSuffix(button.url!, row.payload.url) : null;
    if (button && !urlVariable) throw new UnsendableError('Le lien du message n’appartient pas au site du bouton.');

    const result = await provider.send({
      title: EVENTS[row.eventCode as EventCode].label, to: row.recipient, template: { name: template.name, language: template.language }, variables,
      headerVariable: binding.headerVariable ? cleanValue(row.payload[binding.headerVariable]) : null, urlVariable, fileId, reference: state.key,
    });
    await db.insert(notificationAttempts).values({ ...attempt, ok: true, providerMessageId: result.providerMessageId });
    // Conditionnel : un webhook d'échec a pu arriver avant cette ligne.
    await db.update(notifications).set({ status: 'sent', sentAt: new Date() }).where(and(eq(notifications.id, row.id), eq(notifications.status, 'sending')));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await db.insert(notificationAttempts).values({ ...attempt, ok: false, error: reason.slice(0, 500) });
    logger.warn('Envoi WhatsApp en échec', { notificationId: row.id, reason });
    if (error instanceof WhatsAppProviderError && error.code === 'Files/NotFound' && attempt.attemptNumber < MAX_ATTEMPTS) {
      // Fichier expiré chez le fournisseur : il sera déposé de nouveau, avec une nouvelle clé.
      await db.update(notifications).set({ status: 'failed', providerState: null }).where(eq(notifications.id, row.id));
      throw error;
    }
    const final = error instanceof UnsendableError || (error instanceof WhatsAppProviderError && !error.retryable);
    if (final || (row.smsFallback && attempt.attemptNumber >= MAX_ATTEMPTS)) {
      await abandonWhatsApp(row.id, reason, ['sending']);
      return;
    }
    await db.update(notifications).set({ status: 'failed' }).where(eq(notifications.id, row.id));
    throw error;
  }
}
