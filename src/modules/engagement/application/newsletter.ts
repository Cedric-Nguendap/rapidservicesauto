import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { countEmailAudience, emailAudiencePage, unsubscribeUrl } from '@/modules/customers';
import { notify } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { enqueue } from '@/platform/jobs';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { newsletterCampaigns } from '../infra/schema';

export const NEWSLETTER_LIMITS = { subject: 150, message: 5000 } as const;
const PAGE = 200;

export interface NewsletterInput {
  subject: string;
  message: string;
}

/** Nombre de clients qui recevraient une newsletter maintenant (consentement e-mail, adresse valide). */
export async function newsletterAudience(actor: Actor): Promise<number> {
  requirePermission(actor, 'promotions.manage');
  return countEmailAudience();
}

export async function listNewsletters(actor: Actor, limit = 20) {
  requirePermission(actor, 'promotions.manage');
  return getDb().select().from(newsletterCampaigns).orderBy(desc(newsletterCampaigns.createdAt)).limit(limit);
}

/** Enregistre la campagne et programme son envoi. Renvoie l'identifiant de la campagne. */
export async function sendNewsletter(actor: Actor, input: NewsletterInput): Promise<string> {
  requirePermission(actor, 'promotions.manage');
  const userId = actor.userId;
  if (!userId) throw new AppError('FORBIDDEN', 'Une newsletter est envoyée par un membre de l’équipe.');
  const subject = input.subject.trim();
  const message = input.message.trim();
  if (!subject || subject.length > NEWSLETTER_LIMITS.subject) {
    throw new AppError('VALIDATION_FAILED', `L’objet est obligatoire (${NEWSLETTER_LIMITS.subject} caractères au plus).`);
  }
  if (!message || message.length > NEWSLETTER_LIMITS.message) {
    throw new AppError('VALIDATION_FAILED', `Le message est obligatoire (${NEWSLETTER_LIMITS.message} caractères au plus).`);
  }
  const audience = await countEmailAudience();
  if (audience === 0) throw new AppError('PRECONDITION_FAILED', 'Aucun client n’a accepté de recevoir les e-mails commerciaux.');

  return getDb().transaction(async (tx) => {
    const [campaign] = await tx.insert(newsletterCampaigns)
      .values({ subject, message, audience, createdBy: userId }).returning({ id: newsletterCampaigns.id });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'newsletter.sent', entityType: 'newsletter', entityId: campaign!.id, after: { subject, audience },
    });
    await enqueue('newsletter.send', { campaignId: campaign!.id }, { tx, singletonKey: campaign!.id });
    return campaign!.id;
  });
}

/**
 * Envoi d'une campagne (tâche de fond), page par page. Idempotent : chaque message porte une clé de
 * déduplication par campagne et par client, et la position est enregistrée après chaque page.
 * L'audience est relue à l'envoi : un client désabonné entre-temps ne reçoit rien.
 */
export async function deliverNewsletter(campaignId: string): Promise<number> {
  const db = getDb();
  const [campaign] = await db.select().from(newsletterCampaigns).where(eq(newsletterCampaigns.id, campaignId));
  if (!campaign || campaign.status === 'sent') return 0;

  let cursor = campaign.cursor;
  let delivered = 0;
  for (;;) {
    const page = await emailAudiencePage(cursor, PAGE);
    if (page.length === 0) break;
    const last = page.at(-1)!.id;
    await db.transaction(async (tx) => {
      for (const customer of page) {
        await notify(tx, {
          event: 'marketing.newsletter', channels: ['email'], to: { email: customer.email, customerId: customer.id },
          dedupeKey: `newsletter:${campaign.id}:${customer.id}`,
          data: { subject: campaign.subject, message: campaign.message, unsubscribeUrl: unsubscribeUrl(customer.id, 'email') },
        });
      }
      await tx.update(newsletterCampaigns).set({ cursor: last, sent: campaign.sent + delivered + page.length })
        .where(eq(newsletterCampaigns.id, campaign.id));
    });
    delivered += page.length;
    cursor = last;
    if (page.length < PAGE) break;
  }
  await db.update(newsletterCampaigns).set({ status: 'sent', completedAt: new Date() })
    .where(and(eq(newsletterCampaigns.id, campaign.id), eq(newsletterCampaigns.status, 'sending')));
  return delivered;
}
