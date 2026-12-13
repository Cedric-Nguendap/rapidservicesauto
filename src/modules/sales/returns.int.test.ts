import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { inventoryItems, stockMovements } from '@/modules/inventory/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { deriveCode } from '@/platform/security/derive';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import {
  addToCart, closeReturn, completePickup, decideReturn, getReturn, getReturnableOrder, listReturns, markReadyForPickup, placeOrder, receiveReturn, refundReturn,
  requestReturn, startPreparing,
} from './index';
import { orderItems, orders } from './infra/schema';

const root = systemActor('test');
let variantId: string;

/** Commande retirée au garage et payée au comptoir : 3 articles à 10 000 FCFA. */
async function completedOrder() {
  const { token } = await addToCart({ customerId: null, token: null }, variantId, 3);
  const order = await placeOrder({ customerId: null, token: token! }, {
    contactName: 'Client Retour', contactPhone: '+24177000111', contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
    saveAddress: false, paymentMethod: 'cash_counter', customerNote: null,
  }, { userId: null });
  await startPreparing(root, order.id);
  await markReadyForPickup(root, order.id);
  await completePickup(root, order.id, { code: deriveCode('pickup', order.id), collect: 'cash_counter' });
  const [item] = await getDb().select().from(orderItems).where(eq(orderItems.orderId, order.id));
  return { ...order, itemId: item!.id };
}
const onHand = async () => (await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId)))[0]!.onHand;

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Retours', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Retours')!.id;
  const id = await saveProduct(root, {
    id: null, name: 'Bougie retournée', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'RET-BOUGIE', barcode: null, label: null, price: 10_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 30, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
  await updateSetting('returns.window_days', 14, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['payment.methods', 'returns.window_days']));
});

describe('retours clients', () => {
  it('demande par lien signé, acceptation, réception avec remise en stock partielle, remboursement', async () => {
    const order = await completedOrder();
    const access = { customerId: null, token: order.token };
    expect(await getReturnableOrder(order.number, { customerId: null, token: 'faux' })).toBeNull();
    expect((await getReturnableOrder(order.number, access))!.items[0]).toMatchObject({ quantity: 3, returnable: 3 });

    await expect(requestReturn({ access }, order.id, { reason: 'Mauvaise référence', lines: [{ orderItemId: order.itemId, quantity: 4 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const { id, number } = await requestReturn({ access }, order.id, { reason: 'Mauvaise référence', lines: [{ orderItemId: order.itemId, quantity: 2 }] });
    expect(number).toMatch(/^RET-\d{4}-\d{6}$/);
    // Les quantités déjà demandées ne peuvent pas l'être une seconde fois.
    expect((await getReturnableOrder(order.number, access))!.items[0]!.returnable).toBe(1);
    await expect(requestReturn({ access }, order.id, { reason: 'Encore', lines: [{ orderItemId: order.itemId, quantity: 2 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(receiveReturn(root, id, new Map())).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await decideReturn(root, id, 'approved', null);
    const before = await onHand();
    const line = (await getReturn(root, id))!.lines[0]!;
    await receiveReturn(root, id, new Map([[line.id, 1]]));
    expect(await onHand()).toBe(before + 1);
    const moved = await getDb().select().from(stockMovements).where(eq(stockMovements.reference, number));
    expect(moved).toEqual([expect.objectContaining({ type: 'customer_return', quantity: 1 })]);
    expect((await getDb().select().from(orderItems).where(eq(orderItems.id, order.itemId)))[0]!.qtyReturned).toBe(2);

    const detail = (await getReturn(root, id))!;
    expect(detail.value).toBe(20_000n);
    expect(await refundReturn(root, id, 20_000n)).toMatchObject({ state: 'completed' });
    expect((await getReturn(root, id))!).toMatchObject({ status: 'refunded', refundAmount: 20_000n });
    expect((await getDb().select().from(orders).where(eq(orders.id, order.id)))[0]!.amountRefunded).toBe(20_000n);
    expect((await listReturns(root, { view: 'termines' })).map((r) => r.id)).toContain(id);
  });

  it('refus motivé, puis clôture sans remboursement après échange', async () => {
    const order = await completedOrder();
    const a = await requestReturn({ actor: root }, order.id, { reason: 'Pièce non conforme', lines: [{ orderItemId: order.itemId, quantity: 1 }] });
    await expect(decideReturn(root, a.id, 'rejected', ' ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await decideReturn(root, a.id, 'rejected', 'Pièce montée et endommagée');
    expect((await getReturn(root, a.id))!).toMatchObject({ status: 'rejected', resolution: 'Pièce montée et endommagée' });

    const b = await requestReturn({ actor: root }, order.id, { reason: 'Échange de taille', lines: [{ orderItemId: order.itemId, quantity: 1 }] });
    await decideReturn(root, b.id, 'approved', null);
    await receiveReturn(root, b.id, new Map());
    await expect(refundReturn(root, b.id, 0n)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await closeReturn(root, b.id, 'Échangée contre la bonne référence');
    expect((await getReturn(root, b.id))!.status).toBe('closed');
    await expect(closeReturn(root, b.id, 'encore')).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('demande en ligne fermée hors délai ou sans délai paramétré ; l’équipe peut toujours saisir le retour', async () => {
    const order = await completedOrder();
    const access = { customerId: null, token: order.token };
    const line = [{ orderItemId: order.itemId, quantity: 1 }];
    // Remise il y a 15 jours : délai de 14 jours dépassé.
    await getDb().update(orders).set({ completedAt: new Date(Date.now() - 15 * 86_400_000) }).where(eq(orders.id, order.id));
    expect(await getReturnableOrder(order.number, access)).toBeNull();
    await expect(requestReturn({ access }, order.id, { reason: 'Trop tard', lines: line })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(await getReturnableOrder(order.number, { actor: root })).not.toBeNull();

    await getDb().update(orders).set({ completedAt: new Date() }).where(eq(orders.id, order.id));
    await getDb().delete(siteSettings).where(eq(siteSettings.key, 'returns.window_days'));
    await expect(requestReturn({ access }, order.id, { reason: 'Sans délai', lines: line })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await requestReturn({ actor: root }, order.id, { reason: 'Saisi au comptoir', lines: line });
    await updateSetting('returns.window_days', 14, toAuditActor(root));
  });
});
