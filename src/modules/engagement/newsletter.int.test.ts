import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { saveCustomer, setMarketingPreferences } from '@/modules/customers';
import { users } from '@/modules/identity/infra/schema';
import { notifications } from '@/modules/notifications/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, type Actor } from '@/platform/rbac';
import { deliverNewsletter, listNewsletters, newsletterAudience, sendNewsletter } from './index';
import { newsletterCampaigns } from './infra/schema';

const root = systemActor('test');
let marketer: Actor;

async function customer(name: string, email: string | null) {
  return saveCustomer(root, {
    id: null, type: 'individual', name, companyName: null, taxId: null, tradeRegister: null, email, phone: email ? null : '+24177000999', internalNotes: null, source: 'web',
  });
}

const newsletters = (customerId: string) => getDb().select().from(notifications)
  .where(eq(notifications.customerId, customerId)).then((rows) => rows.filter((r) => r.eventCode === 'marketing.newsletter'));

beforeAll(async () => {
  const userId = uuidv7();
  await getDb().insert(users).values({ id: userId, name: 'Marketing Test', email: `marketing-${userId}@exemple.test`, isStaff: true });
  marketer = { type: 'user', userId, name: 'Marketing Test', isStaff: true, permissions: new Set(['promotions.manage']) };
});

describe('newsletter', () => {
  it('ne part qu’aux clients dont le dernier choix accepte les e-mails, une seule fois par client', async () => {
    const subscribed = await customer('News Abonne', 'news-abonne@exemple.test');
    await setMarketingPreferences(subscribed, { email: true, sms: false }, 'test');
    const revoked = await customer('News Desabonne', 'news-desabonne@exemple.test');
    await setMarketingPreferences(revoked, { email: true, sms: false }, 'test');
    await setMarketingPreferences(revoked, { email: false, sms: false }, 'test');
    const smsOnly = await customer('News Sms', 'news-sms@exemple.test');
    await setMarketingPreferences(smsOnly, { email: false, sms: true }, 'test');
    const noEmail = await customer('News Sans Adresse', null);
    await setMarketingPreferences(noEmail, { email: true, sms: false }, 'test');

    const audience = await newsletterAudience(marketer);
    expect(audience).toBeGreaterThanOrEqual(1);

    const campaignId = await sendNewsletter(marketer, { subject: '  Promo freins  ', message: 'Toutes les plaquettes à −10 %.' });
    const delivered = await deliverNewsletter(campaignId);
    expect(delivered).toBe(audience);

    const [mail] = await newsletters(subscribed);
    expect(mail).toMatchObject({ channel: 'email', recipient: 'news-abonne@exemple.test' });
    expect(mail!.payload).toMatchObject({ subject: 'Promo freins', message: 'Toutes les plaquettes à −10 %.' });
    expect(mail!.payload.unsubscribeUrl).toContain('/desabonnement?');
    for (const id of [revoked, smsOnly, noEmail]) expect(await newsletters(id)).toHaveLength(0);

    // Rejouer la tâche (réessai, redémarrage) n'envoie rien de plus.
    expect(await deliverNewsletter(campaignId)).toBe(0);
    await getDb().update(newsletterCampaigns).set({ status: 'sending', cursor: null }).where(eq(newsletterCampaigns.id, campaignId));
    await deliverNewsletter(campaignId);
    expect(await newsletters(subscribed)).toHaveLength(1);

    const [campaign] = (await listNewsletters(marketer)).filter((c) => c.id === campaignId);
    expect(campaign).toMatchObject({ status: 'sent', audience, subject: 'Promo freins' });
    expect(campaign!.completedAt).toBeInstanceOf(Date);
  });

  it('refuse un message vide, un envoi sans droit ou sans auteur', async () => {
    await expect(sendNewsletter(marketer, { subject: 'Objet', message: '   ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const seller: Actor = { ...marketer, permissions: new Set(['orders.manage']) };
    await expect(sendNewsletter(seller, { subject: 'Objet', message: 'Texte' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(sendNewsletter(root, { subject: 'Objet', message: 'Texte' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
