import { desc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderDocument } from '@/modules/billing';
import { receipts } from '@/modules/billing/infra/schema';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { payments } from '@/modules/payments/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import {
  addToCart, checkDuePayments, checkPayment, collectOrderPayment, markReadyForPickup, paymentLabel, placeOrder, requestOrderMobileMoney, startOnlinePayment, startPreparing,
  type CheckoutInput,
} from './index';
import { completePickup, pickupCode } from './application/orders';
import { orders } from './infra/schema';

const root = systemActor('test');
const cashier: Actor = { type: 'user', userId: null as unknown as string, name: 'Caissier', isStaff: true, permissions: new Set(['orders.manage', 'payments.collect']) };
const seller: Actor = { ...cashier, permissions: new Set(['orders.manage']) };
let variantId: string;

const newOrder = async (over: Partial<CheckoutInput> = {}) => {
  const { token } = await addToCart({ customerId: null, token: null }, variantId, 1);
  return placeOrder({ customerId: null, token: token! }, {
    contactName: 'Client Acompte', contactPhone: '+24174345678', contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
    saveAddress: false, paymentMethod: 'cash_counter', customerNote: null, ...over,
  }, { userId: null });
};
const orderRow = async (id: string) => (await getDb().select().from(orders).where(eq(orders.id, id)))[0]!;
const lastReceipt = async (orderId: string) => (await getDb().select().from(receipts).where(eq(receipts.orderId, orderId)).orderBy(desc(receipts.issuedAt), desc(receipts.number)).limit(1))[0]!;
const makeDue = () => getDb().update(payments).set({ nextCheckAt: new Date(Date.now() - 1000) }).where(inArray(payments.status, ['initiated', 'submitted', 'pending']));

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Acomptes', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Acomptes')!.id;
  const id = await saveProduct(root, {
    id: null, name: 'Article à acompte', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'ACOMPTE-1', barcode: null, label: null, price: 20_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 20, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['payment.methods']));
});

describe('paiement partiel d’une commande', () => {
  it('acompte au comptoir, reçu d’acompte, puis solde exigé à la remise', async () => {
    const order = await newOrder();
    await expect(collectOrderPayment(seller, order.id, 'cash_counter', 5_000n)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(collectOrderPayment(cashier, order.id, 'cash_counter', 20_001n)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await collectOrderPayment(cashier, order.id, 'cash_counter', 5_000n)).toMatchObject({ amount: 5_000n, due: 15_000n });
    const row = await orderRow(order.id);
    expect(row).toMatchObject({ paymentStatus: 'unpaid', amountPaid: 5_000n, reservedUntil: null });
    expect(paymentLabel(row)).toBe('Acompte versé');
    const first = await lastReceipt(order.id);
    expect(first).toMatchObject({ amount: 5_000n });
    expect(first.snapshot.balance).toEqual({ total: '20000', paidBefore: '0', remaining: '15000' });
    expect((await renderDocument('receipt', first.id))!.pdf.subarray(0, 4).toString()).toBe('%PDF');

    // Remise : le reste (15 000) doit être encaissé.
    await startPreparing(root, order.id);
    await markReadyForPickup(root, order.id);
    await expect(completePickup(cashier, order.id, { code: pickupCode(order.id), collect: null })).rejects.toThrow(/15\s000/);
    await completePickup(cashier, order.id, { code: pickupCode(order.id), collect: 'card_terminal' });
    expect(await orderRow(order.id)).toMatchObject({ status: 'completed', paymentStatus: 'paid', amountPaid: 20_000n });
    const last = await lastReceipt(order.id);
    expect(last).toMatchObject({ amount: 15_000n });
    expect(last.snapshot.balance).toEqual({ total: '20000', paidBefore: '5000', remaining: '0' });
    await expect(collectOrderPayment(cashier, order.id, 'cash_counter', null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('demande Mobile Money du personnel pour un acompte, puis le client paie le reste en ligne', async () => {
    const order = await newOrder();
    await expect(requestOrderMobileMoney(seller, order.id, { phone: '+24174345678', operator: 'AIRTEL_GAB', amount: 8_000n })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const started = await requestOrderMobileMoney(cashier, order.id, { phone: '+24174345678', operator: 'AIRTEL_GAB', amount: 8_000n });
    expect(started.state).toBe('pending');
    expect((await orderRow(order.id)).paymentStatus).toBe('pending');
    await expect(collectOrderPayment(cashier, order.id, 'cash_counter', null)).rejects.toMatchObject({ code: 'CONFLICT' });

    await makeDue();
    await checkDuePayments();
    expect(await orderRow(order.id)).toMatchObject({ paymentStatus: 'unpaid', amountPaid: 8_000n, status: 'confirmed' });
    expect((await lastReceipt(order.id)).snapshot.balance).toEqual({ total: '20000', paidBefore: '0', remaining: '12000' });

    // Commande « au garage » avec un acompte : le client peut régler le solde par Mobile Money.
    const rest = await startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '+24174345678', operator: 'AIRTEL_GAB' });
    const [payment] = await getDb().select().from(payments).where(eq(payments.id, rest.paymentId));
    expect(payment!.amount).toBe(12_000n);
    await makeDue();
    await checkDuePayments();
    expect(await orderRow(order.id)).toMatchObject({ paymentStatus: 'paid', amountPaid: 20_000n });
  });

  it('demande refusée par l’opérateur : la commande reste à payer', async () => {
    const order = await newOrder();
    const failed = await requestOrderMobileMoney(cashier, order.id, { phone: '24174345048', operator: 'AIRTEL_GAB', amount: null });
    expect(await checkPayment(failed.paymentId)).toBe('failed');
    expect(await orderRow(order.id)).toMatchObject({ paymentStatus: 'unpaid', amountPaid: 0n });
    // Sans acompte, une commande « au garage » ne se paie pas en ligne côté client.
    await expect(startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '+24174345678', operator: 'AIRTEL_GAB' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});
