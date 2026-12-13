import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { getReturn, addToCart, completePickup, decideReturn, markReadyForPickup, placeOrder, receiveReturn, requestReturn, startPreparing } from '@/modules/sales';
import { orderItems, orders } from '@/modules/sales/infra/schema';
import { auditLogs } from '@/platform/audit/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { deriveCode } from '@/platform/security/derive';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { countPendingReviews, listProductReviews, listReviews, moderateReview, myReviewState, submitReview } from './index';

const root = systemActor('test');
let productId: string;
let variantId: string;

/** Commande retirée et payée : renvoie le client et la ligne. */
async function completedOrder(name: string) {
  const { token } = await addToCart({ customerId: null, token: null }, variantId, 1);
  const order = await placeOrder({ customerId: null, token: token! }, {
    contactName: name, contactPhone: `+2417700${Math.floor(1000 + Math.random() * 8999)}`, contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
    saveAddress: false, paymentMethod: 'cash_counter', customerNote: null,
  }, { userId: null });
  await startPreparing(root, order.id);
  await markReadyForPickup(root, order.id);
  await completePickup(root, order.id, { code: deriveCode('pickup', order.id), collect: 'cash_counter' });
  const [row] = await getDb().select({ customerId: orders.customerId, itemId: orderItems.id }).from(orders).innerJoin(orderItems, eq(orderItems.orderId, orders.id)).where(eq(orders.id, order.id));
  return { ...order, ...row! };
}

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Avis', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Avis')!.id;
  productId = await saveProduct(root, {
    id: null, name: 'Filtre à huile noté', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'AVIS-FILTRE', barcode: null, label: null, price: 8_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 20, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['payment.methods', 'reviews.enabled']));
});

describe('avis clients', () => {
  it('réservés aux clients ayant reçu l’article, publiés après modération', async () => {
    const buyer = await completedOrder('Marie Ndong Koumba');
    // Un client sans achat ne peut pas donner d'avis.
    const other = await completedOrder('Paul Obame');
    await getDb().update(orders).set({ status: 'cancelled' }).where(eq(orders.id, other.id));
    expect(await myReviewState(other.customerId, productId)).toEqual({ eligible: false, review: null });
    await expect(submitReview(other.customerId, productId, { rating: 5, body: 'Très bonne pièce, je recommande.' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await myReviewState(null, productId)).toBeNull();

    await expect(submitReview(buyer.customerId, productId, { rating: 6, body: 'Très bonne pièce, je recommande.' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const pendingBefore = await countPendingReviews();
    await submitReview(buyer.customerId, productId, { rating: 4, title: 'Conforme', body: 'Pièce conforme, montée sans souci.' });
    expect(await countPendingReviews()).toBe(pendingBefore + 1);
    // Pas encore publié.
    expect((await listProductReviews(productId))!.summary.count).toBe(0);

    const [pending] = await listReviews(root, { view: 'a_moderer', q: 'Filtre à huile noté' });
    expect(pending).toMatchObject({ rating: 4, status: 'pending', customerName: 'Marie Ndong Koumba' });
    await moderateReview(root, pending!.id, 'approved', null);
    const published = (await listProductReviews(productId))!;
    expect(published.summary).toMatchObject({ count: 1, average: 4 });
    // Seuls le prénom et l'initiale sont publiés.
    expect(published.items[0]).toMatchObject({ author: 'Marie K.', title: 'Conforme' });
    expect(await getDb().select().from(auditLogs).where(eq(auditLogs.entityId, pending!.id))).toEqual([expect.objectContaining({ action: 'review.approved' })]);

    // Une modification remplace l'avis et le renvoie en modération.
    await submitReview(buyer.customerId, productId, { rating: 2, body: 'Finalement une fuite après 500 km.' });
    expect((await myReviewState(buyer.customerId, productId))!.review).toMatchObject({ status: 'pending', rating: 2, title: null });
    expect((await listProductReviews(productId))!.summary.count).toBe(0);

    await expect(moderateReview(root, pending!.id, 'rejected', '')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await moderateReview(root, pending!.id, 'rejected', 'Coordonnées personnelles dans le texte.');
    expect((await myReviewState(buyer.customerId, productId))!.review).toMatchObject({ status: 'rejected', rejectionReason: 'Coordonnées personnelles dans le texte.' });
  });

  it('article entièrement retourné : plus d’avis possible ; avis désactivés : rien n’est affiché', async () => {
    const buyer = await completedOrder('Jean Mba');
    const { id } = await requestReturn({ actor: root }, buyer.id, { reason: 'Erreur', lines: [{ orderItemId: buyer.itemId, quantity: 1 }] });
    await decideReturn(root, id, 'approved', null);
    await receiveReturn(root, id, new Map([[(await getReturn(root, id))!.lines[0]!.id, 1]]));
    expect((await myReviewState(buyer.customerId, productId))!.eligible).toBe(false);

    await updateSetting('reviews.enabled', false, toAuditActor(root));
    expect(await listProductReviews(productId)).toBeNull();
    expect(await myReviewState(buyer.customerId, productId)).toBeNull();
    await expect(submitReview(buyer.customerId, productId, { rating: 5, body: 'Très bonne pièce, je recommande.' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});
