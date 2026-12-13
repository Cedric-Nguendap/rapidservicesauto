import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  getMarketingPreferences, hasConsent, isValidUnsubscribe, saveCustomer, setMarketingPreferences, unsubscribe, unsubscribeUrl,
} from '@/modules/customers';
import { getDb } from '@/platform/db/client';
import { systemActor } from '@/platform/rbac';
import { listCustomerNotifications, notifyNow, registerConsentCheck, sendNotification } from './index';
import { notifications } from './infra/schema';

const root = systemActor('test');
registerConsentCheck((customerId, channel) => hasConsent(customerId, channel === 'email' ? 'marketing_email' : 'marketing_sms'));

const newCustomer = (name: string) =>
  saveCustomer(root, { id: null, type: 'individual', name, companyName: null, taxId: null, tradeRegister: null, email: `${name.toLowerCase()}@exemple.test`, phone: null, internalNotes: null, source: 'web' });

async function sendNewsletter(customerId: string, key: string) {
  await notifyNow({
    event: 'marketing.newsletter', to: { email: 'abonne@exemple.test', customerId }, dedupeKey: key,
    data: { subject: 'Offre', message: 'Message fictif', unsubscribeUrl: unsubscribeUrl(customerId, 'email') },
  });
  const [row] = await getDb().select().from(notifications).where(eq(notifications.dedupeKey, `marketing.newsletter:${key}:email`));
  await sendNotification(row!.id);
  const [after] = await getDb().select({ status: notifications.status, skipReason: notifications.skipReason }).from(notifications).where(eq(notifications.id, row!.id));
  return after!;
}

describe('préférences de communication', () => {
  it('n’envoie un message marketing qu’avec le consentement du canal', async () => {
    const id = await newCustomer('Marketing');
    expect(await sendNewsletter(id, `nl-${id}-1`)).toEqual({ status: 'skipped', skipReason: 'consentement marketing absent' });

    await setMarketingPreferences(id, { email: true, sms: false }, 'test');
    expect(await getMarketingPreferences(id)).toEqual({ email: true, sms: false });
    expect((await sendNewsletter(id, `nl-${id}-2`)).status).toBe('sent');

    const messages = await listCustomerNotifications(id);
    // Deux envois dans la même milliseconde possibles sous charge : l'ordre entre eux n'est pas garanti.
    expect(messages.map((m) => [m.label, m.status]).sort()).toEqual([['Newsletter', 'sent'], ['Newsletter', 'skipped']]);
  });

  it('désabonne par lien signé, sans connexion', async () => {
    const id = await newCustomer('Desabonnement');
    await setMarketingPreferences(id, { email: true, sms: true }, 'test');
    const url = new URL(unsubscribeUrl(id, 'email'));
    const token = url.searchParams.get('t')!;

    expect(isValidUnsubscribe(id, 'sms', token)).toBe(false);
    expect(await unsubscribe(id, 'email', 'faux-jeton')).toBe(false);
    expect(await unsubscribe(id, 'email', token)).toBe(true);
    expect(await getMarketingPreferences(id)).toEqual({ email: false, sms: true });
    expect(await unsubscribe(id, 'email', token)).toBe(true); // idempotent
  });
});
