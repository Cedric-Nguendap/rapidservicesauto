import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { saveCustomer, setMarketingPreferences } from '@/modules/customers';
import { adjustStock } from '@/modules/inventory';
import { notifications } from '@/modules/notifications/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { addToCart, sendCartReminders } from './index';
import { carts } from './infra/schema';

const root = systemActor('test');
let variantId: string;

/** Client avec un panier d'un article, inactif depuis `hoursAgo` heures. */
async function abandonedCart(name: string, hoursAgo: number, consent: boolean) {
  const customerId = await saveCustomer(root, {
    id: null, type: 'individual', name, companyName: null, taxId: null, tradeRegister: null, email: `${name.toLowerCase().replace(/\W/g, '')}@exemple.test`, phone: null, internalNotes: null, source: 'web',
  });
  if (consent) await setMarketingPreferences(customerId, { email: true, sms: false }, 'test');
  await addToCart({ customerId, token: null }, variantId, 1);
  const [cart] = await getDb().update(carts).set({ lastActivityAt: new Date(Date.now() - hoursAgo * 3_600_000) }).where(eq(carts.customerId, customerId)).returning();
  return { customerId, cartId: cart!.id };
}

const reminders = (customerId: string) => getDb().select().from(notifications)
  .where(eq(notifications.customerId, customerId)).then((rows) => rows.filter((r) => r.eventCode === 'marketing.cart_abandoned'));

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Relances', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Relances')!.id;
  const id = await saveProduct(root, {
    id: null, name: 'Essuie-glace relancé', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'RELANCE-EG', barcode: null, label: null, price: 5_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 10, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['marketing.cart_reminder_hours']));
});

describe('relance des paniers abandonnés', () => {
  it('une seule relance, au client consentant, après le délai ; jamais sans paramètre', async () => {
    const due = await abandonedCart('Relance Consentie', 30, true);
    const noConsent = await abandonedCart('Relance Refusee', 30, false);
    const recent = await abandonedCart('Relance Recente', 2, true);
    const tooOld = await abandonedCart('Relance Ancienne', 24 * 10, true);

    // Sans délai paramétré : aucune relance.
    await sendCartReminders();
    expect(await reminders(due.customerId)).toHaveLength(0);

    await updateSetting('marketing.cart_reminder_hours', 24, toAuditActor(root));
    await sendCartReminders();
    const [mail] = await reminders(due.customerId);
    expect(mail).toMatchObject({ channel: 'email', category: 'marketing' });
    expect((mail!.payload as Record<string, string>).unsubscribeUrl).toContain('/desabonnement?');
    expect(await reminders(noConsent.customerId)).toHaveLength(0);
    expect(await reminders(recent.customerId)).toHaveLength(0);
    expect(await reminders(tooOld.customerId)).toHaveLength(0);
    // Le panier sans consentement est marqué : il n'est pas réexaminé à chaque passage.
    expect((await getDb().select().from(carts).where(eq(carts.id, noConsent.cartId)))[0]!.reminderSentAt).not.toBeNull();

    // Pas de seconde relance pour la même période d'inactivité…
    await sendCartReminders();
    expect(await reminders(due.customerId)).toHaveLength(1);
    // …mais une nouvelle activité puis un nouvel abandon relancent.
    await addToCart({ customerId: due.customerId, token: null }, variantId, 1);
    await getDb().update(carts).set({ lastActivityAt: new Date(Date.now() - 30 * 3_600_000) }).where(eq(carts.id, due.cartId));
    await sendCartReminders();
    expect(await reminders(due.customerId)).toHaveLength(2);
    expect(await getDb().select().from(notifications).where(like(notifications.dedupeKey, `marketing.cart_abandoned:cart:${due.cartId}:%`))).toHaveLength(2);
  });
});
