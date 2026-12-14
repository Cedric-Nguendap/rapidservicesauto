import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { customers } from '@/modules/customers/infra/schema';
import { saveRateRule, saveZone } from '@/modules/fulfillment';
import { ensureDefaultRoles, inviteStaff, getUserPermissions } from '@/modules/identity';
import { roles } from '@/modules/identity/infra/schema';
import { adjustStock } from '@/modules/inventory';
import { inventoryItems, stockReservations } from '@/modules/inventory/infra/schema';
import { notifications } from '@/modules/notifications/infra/schema';
import { payments } from '@/modules/payments/infra/schema';
import { coupons } from '@/modules/pricing/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { deriveCode } from '@/platform/security/derive';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import {
  addToCart, assignDriver, cancelOrderAsCustomer, collectPayment, completeDelivery, completePickup, dispatchOrder, expireOrders, failDelivery,
  findOrderForTracking, getOrderForCustomer, listMyDeliveries, markReadyForPickup, placeOrder, renderOrderDeliveryNote, setCartCoupon, startPreparing, type CheckoutInput,
} from './index';
import { orders } from './infra/schema';

const root = systemActor('test');
let stocked: string;
let onOrder: string;
let zoneId: string;
let driver: Actor;

const make = async (sku: string, price: bigint, availability: 'stock' | 'on_order', categoryId: string, stock: number) => {
  const id = await saveProduct(root, {
    id: null, name: sku, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability, leadTimeDays: availability === 'on_order' ? 5 : null, lowStockThreshold: null, weightG: 1500 }],
  });
  const variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  if (stock) await adjustStock(root, { variantId, quantity: stock, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  return variantId;
};

const stockOf = async (variantId: string) => (await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId)))[0];

const guestCart = async (lines: [string, number][]) => {
  let token: string | null = null;
  for (const [variantId, qty] of lines) token = (await addToCart({ customerId: null, token }, variantId, qty)).token ?? token;
  return { customerId: null, token };
};

const pickup = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  contactName: 'Client Commande', contactPhone: '+24177123456', contactEmail: 'client@exemple.test', fulfillmentMethod: 'pickup', zoneId: null, address: null,
  saveAddress: false, paymentMethod: 'cash_counter', customerNote: null, ...over,
});

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Commandes', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Commandes')!.id;
  stocked = await make('ORD-STOCK', 10_000n, 'stock', categoryId, 10);
  onOrder = await make('ORD-ONORDER', 30_000n, 'on_order', categoryId, 0);
  const audit = toAuditActor(root);
  await updateSetting('fulfillment.delivery_enabled', true, audit);
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: true }, audit);
  await updateSetting('stock.offline_payment_reservation_hours', 48, audit);
  zoneId = await saveZone(root, { id: null, name: 'Libreville centre (test)', description: null, areas: 'Louis, Glass', isActive: true, position: 0 });
  await saveRateRule(root, { id: null, zoneId, ruleType: 'flat', minWeightG: null, maxWeightG: null, minAmount: null, maxAmount: null, fee: 2_000n, freeAboveAmount: 100_000n, priority: 0, isActive: true });
  await ensureDefaultRoles();
  const [driverRole] = await getDb().select().from(roles).where(eq(roles.code, 'driver'));
  const driverId = await inviteStaff(root, { name: 'Livreur test', email: 'livreur@exemple.test', phone: null, jobTitle: null, roleIds: [driverRole!.id] });
  driver = { type: 'user', userId: driverId, name: 'Livreur test', isStaff: true, permissions: (await getUserPermissions(driverId)).permissions };
});

// La base de test est partagée entre fichiers : on remet les paramètres dans leur état initial.
afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['fulfillment.delivery_enabled', 'payment.methods', 'stock.offline_payment_reservation_hours']));
});

describe('commande et retrait au garage', () => {
  it('réserve le stock, clôt le panier et refuse le double envoi', async () => {
    const owner = await guestCart([[stocked, 3]]);
    const before = await stockOf(stocked);
    const order = await placeOrder(owner, pickup(), { userId: null });
    expect(order.number).toMatch(/^CMD-\d{4}-\d{6}$/);
    const after = await stockOf(stocked);
    expect(after!.reserved - before!.reserved).toBe(3);
    await expect(placeOrder(owner, pickup(), { userId: null })).rejects.toThrow(/vide|déjà/);
    const [row] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: 'confirmed', paymentStatus: 'unpaid', subtotal: 30_000n, grandTotal: 30_000n });
    expect(row!.reservedUntil!.getTime()).toBeGreaterThan(Date.now() + 47 * 3_600_000);
    expect((await getDb().select().from(notifications).where(eq(notifications.eventCode, 'order.placed'))).length).toBeGreaterThan(0);
  });

  it('remet la commande contre le code et l’encaissement, puis sort le stock', async () => {
    const order = await placeOrder(await guestCart([[stocked, 2]]), pickup(), { userId: null });
    const before = await stockOf(stocked);
    await startPreparing(root, order.id);
    await markReadyForPickup(root, order.id);
    const seen = await getOrderForCustomer(order.number, { customerId: null, token: order.token });
    expect(seen!.pickupCode).toBe(deriveCode('pickup', order.id));
    expect(await getOrderForCustomer(order.number, { customerId: null, token: 'faux' })).toBeNull();
    await expect(completePickup(root, order.id, { code: '000000' === seen!.pickupCode ? '111111' : '000000', collect: 'cash_counter' })).rejects.toThrow(/Code incorrect/);
    await expect(completePickup(root, order.id, { code: seen!.pickupCode!, collect: null })).rejects.toThrow(/Encaissez/);
    await completePickup(root, order.id, { code: seen!.pickupCode!, collect: 'cash_counter' });
    const after = await stockOf(stocked);
    expect([before!.onHand - after!.onHand, before!.reserved - after!.reserved]).toEqual([2, 2]);
    const [row] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: 'completed', paymentStatus: 'paid', amountPaid: 20_000n });
    expect(await getDb().select().from(payments).where(eq(payments.orderId, order.id))).toHaveLength(1);
  });

  it('réserve un article sur commande seulement quand il est arrivé', async () => {
    const order = await placeOrder(await guestCart([[onOrder, 1]]), pickup(), { userId: null });
    await startPreparing(root, order.id);
    await expect(markReadyForPickup(root, order.id)).rejects.toThrow(/Stock insuffisant/);
    await adjustStock(root, { variantId: onOrder, quantity: 1, type: 'adjustment', reason: 'réception', unitCost: null, requestId: uuidv7() });
    await markReadyForPickup(root, order.id);
    expect((await stockOf(onOrder))!.reserved).toBe(1);
  });
});

describe('livraison', () => {
  it('calcule les frais, affecte un livreur et gère échec puis remise avec encaissement', async () => {
    const order = await placeOrder(await guestCart([[stocked, 1]]), pickup({
      fulfillmentMethod: 'delivery', zoneId, paymentMethod: 'cash_on_delivery',
      address: { recipientName: 'Client', phone: '+24177123456', city: 'Libreville', district: 'Louis', landmark: 'Pharmacie', street: null, additionalInfo: null },
    }), { userId: null });
    const [row] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect([row!.shippingTotal, row!.grandTotal, row!.shippingAddress!.zoneName]).toEqual([2_000n, 12_000n, 'Libreville centre (test)']);
    await startPreparing(root, order.id);
    await expect(dispatchOrder(root, order.id)).rejects.toThrow(/livreur/);
    await expect(assignDriver(root, order.id, (await getDb().select().from(customers).limit(1))[0]!.id)).rejects.toThrow();
    await assignDriver(root, order.id, driver.userId);
    expect((await listMyDeliveries(driver)).map((d) => d.number)).toContain(order.number);
    await dispatchOrder(driver, order.id);
    // Bon de livraison : le livreur affecté l'imprime ; refusé à un livreur qui n'est pas affecté.
    const note = await renderOrderDeliveryNote(driver, order.id);
    expect(note?.filename).toBe(`BL-${order.number}.pdf`);
    expect(note!.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await renderOrderDeliveryNote({ ...driver, userId: uuidv7() }, order.id)).toBeNull();
    await failDelivery(driver, order.id, 'Client absent');
    expect((await getDb().select().from(orders).where(eq(orders.id, order.id)))[0]!.status).toBe('preparing');
    await dispatchOrder(driver, order.id);
    const code = (await getOrderForCustomer(order.number, { customerId: null, token: order.token }))!.handoverCode!;
    await expect(completeDelivery(driver, order.id, { code, collected: false })).rejects.toThrow(/Encaissez/);
    await completeDelivery(driver, order.id, { code, collected: true });
    const [done] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(done).toMatchObject({ status: 'completed', paymentStatus: 'paid' });
    const [payment] = await getDb().select().from(payments).where(eq(payments.orderId, order.id));
    expect(payment).toMatchObject({ method: 'cash_on_delivery', collectedBy: driver.userId, amount: 12_000n });
  });

  it('refuse une livraison à un livreur qui n’y est pas affecté', async () => {
    const order = await placeOrder(await guestCart([[stocked, 1]]), pickup({
      fulfillmentMethod: 'delivery', zoneId, paymentMethod: 'cash_on_delivery',
      address: { recipientName: 'Client', phone: '+24177123456', city: 'Libreville', district: 'Glass', landmark: null, street: null, additionalInfo: null },
    }), { userId: null });
    await startPreparing(root, order.id);
    await expect(dispatchOrder(driver, order.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('expiration, annulation et suivi', () => {
  it('annule à expiration, libère le stock et rend le code promo', async () => {
    await getDb().insert(coupons).values({ code: 'ORDTEST', label: '-1000', type: 'fixed_amount', value: 1000, startsAt: new Date(Date.now() - 60_000), usageLimitTotal: 5 });
    const owner = await guestCart([[stocked, 1]]);
    await setCartCoupon(owner, 'ORDTEST');
    const order = await placeOrder(owner, pickup(), { userId: null });
    const reserved = (await stockOf(stocked))!.reserved;
    expect((await getDb().select().from(coupons).where(eq(coupons.code, 'ORDTEST')))[0]!.usedCount).toBe(1);
    await getDb().update(orders).set({ reservedUntil: new Date(Date.now() - 1000) }).where(eq(orders.id, order.id));
    expect(await expireOrders()).toBeGreaterThanOrEqual(1);
    const [row] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: 'cancelled', cancelReason: 'Délai de réservation dépassé' });
    expect((await stockOf(stocked))!.reserved).toBe(reserved - 1);
    expect((await getDb().select().from(coupons).where(eq(coupons.code, 'ORDTEST')))[0]!.usedCount).toBe(0);
    const active = await getDb().select().from(stockReservations).where(and(eq(stockReservations.status, 'active'), eq(stockReservations.sourceType, 'order_item')));
    expect(active.every((r) => r.quantity > 0)).toBe(true);
  });

  it('retrouve la commande par numéro et téléphone, et laisse le client annuler avant préparation seulement', async () => {
    const order = await placeOrder(await guestCart([[stocked, 1]]), pickup(), { userId: null });
    expect(await findOrderForTracking(order.number.toLowerCase(), '077 12 34 56')).toEqual({ number: order.number, token: order.token });
    expect(await findOrderForTracking(order.number, '066000000')).toBeNull();
    await expect(cancelOrderAsCustomer(order.id, { customerId: null, token: 'x', userId: null })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await cancelOrderAsCustomer(order.id, { customerId: null, token: order.token, userId: null });
    const paid = await placeOrder(await guestCart([[stocked, 1]]), pickup(), { userId: null });
    await collectPayment(root, paid.id, 'cash_counter');
    await expect(cancelOrderAsCustomer(paid.id, { customerId: null, token: paid.token, userId: null })).rejects.toThrow(/préparation|contactez/);
  });
});
