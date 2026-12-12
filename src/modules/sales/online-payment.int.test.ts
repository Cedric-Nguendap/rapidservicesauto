import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { notifications } from '@/modules/notifications/infra/schema';
import { listReconciliations } from '@/modules/payments';
import { payments, refunds } from '@/modules/payments/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import {
  addToCart, cancelOrder, checkDuePayments, checkPayment, collectPayment, handleProviderCallback, placeOrder, reconcilePayments, refundOrder, startOnlinePayment,
  type CheckoutInput,
} from './index';
import { orders } from './infra/schema';

const root = systemActor('test');
let variantId: string;

const checkout = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  contactName: 'Client Mobile Money', contactPhone: '+24174345678', contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
  saveAddress: false, paymentMethod: 'mobile_money_online', customerNote: null, ...over,
});

const newOrder = async (over: Partial<CheckoutInput> = {}) => {
  const { token } = await addToCart({ customerId: null, token: null }, variantId, 1);
  return placeOrder({ customerId: null, token: token! }, checkout(over), { userId: null });
};
const orderRow = async (id: string) => (await getDb().select().from(orders).where(eq(orders.id, id)))[0]!;
/** Rend les vérifications planifiées immédiatement dues. */
const makeDue = () => getDb().update(payments).set({ nextCheckAt: new Date(Date.now() - 1000) }).where(inArray(payments.status, ['initiated', 'submitted', 'pending']));

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Paiements', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Paiements')!.id;
  const id = await saveProduct(root, {
    id: null, name: 'Article payé en ligne', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'PAY-ONLINE', barcode: null, label: null, price: 15_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 50, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['payment.methods']));
});

describe('paiement Mobile Money', () => {
  it('confirme la commande une seule fois après vérification du statut', async () => {
    const order = await newOrder();
    expect((await orderRow(order.id)).status).toBe('pending_payment');
    const started = await startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '+241 74 34 56 78', operator: 'AIRTEL_GAB' });
    expect(started.state).toBe('pending');
    await expect(startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '+24174345678', operator: 'AIRTEL_GAB' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const [payment] = await getDb().select().from(payments).where(eq(payments.id, started.paymentId));
    expect(payment).toMatchObject({ status: 'submitted', amount: 15_000n, payerMsisdn: '24174345678', providerChannel: 'AIRTEL_GAB' });

    await makeDue();
    expect(await checkDuePayments()).toBeGreaterThanOrEqual(1);
    expect(await orderRow(order.id)).toMatchObject({ status: 'confirmed', paymentStatus: 'paid', amountPaid: 15_000n, reservedUntil: null });
    expect(await checkPayment(started.paymentId)).toBe('completed');
    expect((await orderRow(order.id)).amountPaid).toBe(15_000n);
    const sent = await getDb().select().from(notifications).where(eq(notifications.eventCode, 'payment.succeeded'));
    expect(sent.length).toBeGreaterThan(0);
  });

  it('remet la commande en attente après un échec et permet de réessayer', async () => {
    const order = await newOrder();
    const access = { customerId: null, token: order.token };
    const failed = await startOnlinePayment(order.id, access, { phone: '24174345048', operator: 'AIRTEL_GAB' });
    expect(await checkPayment(failed.paymentId)).toBe('failed');
    expect(await orderRow(order.id)).toMatchObject({ status: 'pending_payment', paymentStatus: 'unpaid' });
    const [payment] = await getDb().select().from(payments).where(eq(payments.id, failed.paymentId));
    expect(payment!.failureCode).toBe('INSUFFICIENT_BALANCE');
    const retry = await startOnlinePayment(order.id, access, { phone: '24174345678', operator: 'AIRTEL_GAB' });
    expect(await checkPayment(retry.paymentId)).toBe('completed');
    await expect(startOnlinePayment(order.id, { customerId: null, token: 'faux' }, { phone: '24174345678', operator: 'AIRTEL_GAB' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('ne croit pas le contenu d’un callback : il relit le statut chez l’opérateur', async () => {
    const order = await newOrder();
    const started = await startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '24174345128', operator: 'AIRTEL_GAB' });
    const [payment] = await getDb().select().from(payments).where(eq(payments.id, started.paymentId));
    await handleProviderCallback({ depositId: payment!.providerTransactionId, status: 'COMPLETED', amount: '15000' });
    expect((await orderRow(order.id)).paymentStatus).toBe('pending');
    expect((await getDb().select().from(payments).where(eq(payments.id, started.paymentId)))[0]!.status).toBe('pending');
    await handleProviderCallback({ depositId: 'inconnu', status: 'COMPLETED' });
  });

  it('refuse un numéro invalide et un opérateur inconnu', async () => {
    const order = await newOrder();
    await expect(startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '12', operator: 'AIRTEL_GAB' })).rejects.toThrow(/invalide/);
    await expect(startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '24174345678', operator: 'MTN_XX' })).rejects.toThrow(/opérateur/);
  });
});

describe('remboursements et rapprochement', () => {
  it('rembourse en partie puis en totalité, et autorise alors l’annulation', async () => {
    const order = await newOrder();
    const started = await startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '24174345678', operator: 'AIRTEL_GAB' });
    await checkPayment(started.paymentId);
    await expect(cancelOrder(root, order.id, 'test')).rejects.toThrow(/remboursez/);
    await expect(refundOrder(root, order.id, { amount: 20_000n, reason: 'trop' })).rejects.toThrow(/au plus/);
    const partial = await refundOrder(root, order.id, { amount: 5_000n, reason: 'Geste commercial' });
    expect(partial.state).toBe('pending');
    await getDb().update(refunds).set({ nextCheckAt: new Date(Date.now() - 1000) });
    await checkDuePayments();
    expect(await orderRow(order.id)).toMatchObject({ paymentStatus: 'partially_refunded', amountRefunded: 5_000n });
    await refundOrder(root, order.id, { amount: 10_000n, reason: 'Annulation' });
    await getDb().update(refunds).set({ nextCheckAt: new Date(Date.now() - 1000) });
    await checkDuePayments();
    expect((await orderRow(order.id)).paymentStatus).toBe('refunded');
    await cancelOrder(root, order.id, 'Client remboursé');
    expect((await orderRow(order.id)).status).toBe('cancelled');
  });

  it('enregistre directement le remboursement d’un paiement en espèces', async () => {
    const order = await newOrder({ paymentMethod: 'cash_counter' });
    await collectPayment(root, order.id, 'cash_counter');
    const result = await refundOrder(root, order.id, { amount: 15_000n, reason: 'Article refusé' });
    expect(result.state).toBe('completed');
    expect((await orderRow(order.id)).paymentStatus).toBe('refunded');
  });

  it('signale un paiement réussi chez nous mais échoué chez l’opérateur', async () => {
    const order = await newOrder();
    const started = await startOnlinePayment(order.id, { customerId: null, token: order.token }, { phone: '24174345068', operator: 'AIRTEL_GAB' });
    await getDb().update(payments).set({ status: 'completed', completedAt: new Date() }).where(eq(payments.id, started.paymentId));
    const run = await reconcilePayments(root, { from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 1000) });
    expect(run.issues).toBeGreaterThanOrEqual(1);
    const { open } = await listReconciliations(root);
    expect(open.find((i) => i.paymentId === started.paymentId)?.issue).toBe('status_mismatch');
  });
});
