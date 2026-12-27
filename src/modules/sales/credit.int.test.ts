import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customerDebts, dayOf, invoiceFollowup, listInvoices, sendPaymentReminders } from '@/modules/billing';
import { invoices, receipts } from '@/modules/billing/infra/schema';
import { payments } from '@/modules/payments/infra/schema';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { saveCustomer, setCustomerCredit } from '@/modules/customers';
import { adjustStock } from '@/modules/inventory';
import { notifications } from '@/modules/notifications/infra/schema';
import { customerHistory } from '@/modules/reporting';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { checkDuePayments, collectCreditOrderPayment, creditStatus, requestOrderMobileMoney, invoiceOrder, markReadyForPickup, placeBackofficeOrder, startPreparing, type BackofficeOrderInput } from './index';
import { completePickup, pickupCode } from './application/orders';
import { orders } from './infra/schema';

const root = systemActor('test');
const clerk: Actor = { type: 'user', userId: null as unknown as string, name: 'Vendeur', isStaff: true, permissions: new Set(['orders.manage', 'payments.collect', 'customers.manage']) };
const SETTINGS = ['payment.methods', 'billing.invoices_enabled', 'company.legal_name', 'billing.legal_mentions', 'billing.payment_reminder_days'] as const;
let variantId: string;
let customerId: string;

const order = (over: Partial<BackofficeOrderInput> = {}): BackofficeOrderInput => ({
  customerId, contactName: null, contactPhone: null, contactEmail: null, lines: [{ variantId, quantity: 2 }],
  paymentMethod: 'on_account', collect: null, handOver: false, note: null, ...over,
});
const orderRow = async (id: string) => (await getDb().select().from(orders).where(eq(orders.id, id)))[0]!;
const hand = async (id: string) => {
  await startPreparing(root, id);
  await markReadyForPickup(root, id);
  await completePickup(root, id, { code: pickupCode(id), collect: null });
};

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Crédit', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Crédit')!.id;
  const productId = await saveProduct(root, {
    id: null, name: 'Plaquettes crédit', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'CRD-PLAQ', barcode: null, label: null, price: 8_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 30, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  const audit = toAuditActor(root);
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: false }, audit);
  await updateSetting('billing.invoices_enabled', true, audit);
  await updateSetting('company.legal_name', 'Rapide Services Auto (test)', audit);
  await updateSetting('billing.legal_mentions', 'Mentions légales fictives de test.', audit);
  customerId = await saveCustomer(root, {
    id: null, type: 'business', name: 'Jean Mba', companyName: 'Flotte Crédit Test', taxId: 'NIF-CRD', tradeRegister: null,
    email: null, phone: '+24166300001', internalNotes: null, source: 'counter',
  });
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, [...SETTINGS]));
});

describe('vente à crédit', () => {
  it('exige l’autorisation d’un responsable des paiements', async () => {
    await expect(placeBackofficeOrder(root, order())).rejects.toThrow(/pas autorisé/);
    await expect(setCustomerCredit(clerk, customerId, { allowed: true, limit: null, termsDays: null })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await setCustomerCredit(root, customerId, { allowed: true, limit: 40_000n, termsDays: 15 });
    expect(await creditStatus(customerId)).toMatchObject({ terms: { allowed: true, limit: 40_000n, termsDays: 15 }, exposure: 0n, available: 40_000n });
  });

  let first: string;

  it('enregistre la commande sans encaissement ni expiration, dans la limite du plafond', async () => {
    ({ id: first } = await placeBackofficeOrder(clerk, order({ purchaseOrderNumber: 'BC-CRD-1' })));
    const row = await orderRow(first);
    expect([row.status, row.paymentStatus, row.paymentMethod, row.reservedUntil]).toEqual(['confirmed', 'unpaid', 'on_account', null]);
    expect((await creditStatus(customerId))!.exposure).toBe(16_000n);
    // 16 000 en cours + 3 × 8 000 = 40 000 : accepté ; un article de plus dépasserait le plafond.
    await expect(placeBackofficeOrder(clerk, order({ lines: [{ variantId, quantity: 4 }] }))).rejects.toThrow(/Plafond de crédit dépassé/);
    await expect(invoiceOrder(root, first)).rejects.toThrow(/payée/); // pas avant la remise
  });

  it('remise sans paiement : facture émise d’office, échéance selon le délai du client', async () => {
    await hand(first);
    const row = await orderRow(first);
    expect([row.status, row.paymentStatus]).toEqual(['completed', 'unpaid']);
    const [invoice] = await getDb().select().from(invoices).where(eq(invoices.orderId, first));
    expect(invoice).toMatchObject({ grandTotal: 16_000n, purchaseOrderNumber: 'BC-CRD-1' });
    expect(invoice!.billTo).toMatchObject({ companyName: 'Flotte Crédit Test', taxId: 'NIF-CRD' });
    const followup = await invoiceFollowup(getDb(), invoice!.id);
    expect(followup).toMatchObject({ dueDate: dayOf(new Date(Date.now() + 15 * 86_400_000)), note: 'Vente à crédit : paiement à 15 jours.' });
    expect((await customerDebts(customerId)).total).toBe(16_000n);
    expect((await listInvoices(root, { status: 'unpaid', q: 'BC-CRD-1' })).rows.map((r) => r.id)).toEqual([invoice!.id]);
    expect((await creditStatus(customerId))!.exposure).toBe(16_000n);
  });

  it('acompte puis solde : la commande passe « payée » avec sa facture', async () => {
    expect(await collectCreditOrderPayment(clerk, first, 'cash_counter', 6_000n)).toMatchObject({ amount: 6_000n, due: 10_000n });
    expect(await orderRow(first)).toMatchObject({ paymentStatus: 'unpaid', amountPaid: 6_000n });
    await expect(collectCreditOrderPayment(clerk, first, 'cash_counter', 10_001n)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await collectCreditOrderPayment(clerk, first, 'bank_transfer', null);
    expect(await orderRow(first)).toMatchObject({ paymentStatus: 'paid', amountPaid: 16_000n });
    expect((await customerDebts(customerId)).total).toBe(0n);
    await expect(collectCreditOrderPayment(clerk, first, 'cash_counter', null)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('relance une vente à crédit avec le lien de la commande', async () => {
    const { id } = await placeBackofficeOrder(clerk, order({ lines: [{ variantId, quantity: 1 }] }));
    await hand(id);
    const [invoice] = await getDb().select().from(invoices).where(eq(invoices.orderId, id));
    await updateSetting('billing.payment_reminder_days', 7, toAuditActor(root));
    await sendPaymentReminders(new Date(Date.now() + 16 * 86_400_000));
    expect((await invoiceFollowup(getDb(), invoice!.id))!.remindersSent).toBe(1);
    const [sms] = await getDb().select().from(notifications).where(like(notifications.dedupeKey, `invoice.payment_reminder:invoice:${invoice!.id}:reminder:1:%`));
    expect(sms?.payload).toMatchObject({ name: 'Flotte Crédit Test', url: expect.stringContaining(`/commande/${(await orderRow(id)).number}?t=`) });
  });

  it('retirer l’autorisation bloque les nouvelles ventes, pas le recouvrement', async () => {
    await setCustomerCredit(root, customerId, { allowed: false, limit: null, termsDays: null });
    await expect(placeBackofficeOrder(clerk, order({ lines: [{ variantId, quantity: 1 }] }))).rejects.toThrow(/pas autorisé/);
    expect((await customerDebts(customerId)).total).toBe(8_000n);
  });

  it('demande Mobile Money sur une vente à crédit remise : l’acompte est imputé à la facture', async () => {
    const [open] = await getDb().select().from(orders).where(and(eq(orders.customerId, customerId), eq(orders.paymentStatus, 'unpaid')));
    const started = await requestOrderMobileMoney(clerk, open!.id, { phone: '+24174345678', operator: 'AIRTEL_GAB', amount: 3_000n });
    expect(started.state).toBe('pending');
    await getDb().update(payments).set({ nextCheckAt: new Date(Date.now() - 1000) }).where(eq(payments.id, started.paymentId));
    await checkDuePayments();
    expect(await orderRow(open!.id)).toMatchObject({ paymentStatus: 'unpaid', amountPaid: 3_000n });
    expect((await customerDebts(customerId)).total).toBe(5_000n);
    const [payment] = await getDb().select().from(payments).where(eq(payments.id, started.paymentId));
    const [receipt] = await getDb().select().from(receipts).where(eq(receipts.paymentId, payment!.id));
    expect(receipt!.snapshot.balance).toEqual({ total: '8000', paidBefore: '0', remaining: '5000' });
    // Remise de l'état attendu par la suite : solde au comptoir.
    await collectCreditOrderPayment(clerk, open!.id, 'cash_counter', 3_000n);
  });

  it('historique du client : réglé, reste dû, et rien de plus pour qui ne voit pas les factures', async () => {
    const history = await customerHistory(root, customerId);
    expect(history.summary).toMatchObject({ invoiced: 24_000n, paid: 22_000n, due: 2_000n, orders: 2, visits: 0 });
    expect(history.orders!.map((o) => [o.state, o.due])).toEqual([['due', 2_000n], ['paid', 0n]]);
    expect(history.invoices!.map((i) => [i.state, i.paid, i.due])).toEqual([['due', 6_000n, 2_000n], ['paid', 16_000n, 0n]]);

    const reader: Actor = { ...clerk, permissions: new Set(['customers.read', 'orders.read']) };
    const limited = await customerHistory(reader, customerId);
    expect([limited.money, limited.invoices, limited.interventions]).toEqual([false, null, null]);
    expect(limited.summary).toMatchObject({ invoiced: 0n, paid: 0n, due: 0n, orders: 2 });
    expect(limited.orders!.map((o) => [o.state, o.total])).toEqual([['due', 0n], ['paid', 0n]]);
    await expect(customerHistory({ ...clerk, permissions: new Set() }, customerId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
