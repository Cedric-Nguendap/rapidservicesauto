import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  collectInvoicePayment, customerDebts, customerDebtTotal, debtSummary, documentOwner, invoiceFollowup, listInvoices, remindInvoiceNow, renderDocument, sendPaymentReminders,
} from '@/modules/billing';
import { invoiceFollowups, receipts } from '@/modules/billing/infra/schema';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { listCustomers, saveCustomerVehicle } from '@/modules/customers';
import { addDays, localDay } from '@/modules/garage';
import { adjustStock } from '@/modules/inventory';
import { notifications } from '@/modules/notifications/infra/schema';
import { payments } from '@/modules/payments/infra/schema';
import { createQuote, recordQuoteDecision, saveQuoteDraft, sendQuote } from '@/modules/quotes';
import { checkPayment, requestInvoiceMobileMoney, startInvoicePayment } from '@/modules/sales';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { deriveToken } from '@/platform/security/derive';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import {
  addPart, canAccessInterventionDocuments, changePhase, consumePart, getIntervention, getInterventionForCustomer, getInvoiceDraft, invoiceIntervention,
  openIntervention, setInterventionPurchaseOrder, vehicleHistory, type OpenInterventionInput,
} from './index';

const root = systemActor('test');
const SETTINGS = ['payment.methods', 'billing.invoices_enabled', 'company.legal_name', 'billing.legal_mentions', 'billing.payment_reminder_days'] as const;
let filter: string;

const walkIn = (over: Partial<OpenInterventionInput> = {}): OpenInterventionInput => ({
  customerId: null, contactName: 'Client facture atelier', contactPhone: '+241 74 34 56 78', contactEmail: null, customerVehicleId: null,
  vehicleText: 'Nissan Navara', appointmentId: null, quoteId: null, reportedProblem: 'Vidange', mileageIn: 87_000, estimatedCompletionAt: null, ...over,
});

/** Intervention terminée avec un filtre posé (12 000 FCFA). */
async function finished(over: Partial<OpenInterventionInput> = {}) {
  const { id } = await openIntervention(root, walkIn(over));
  await addPart(root, id, { variantId: filter, quantity: 1 });
  await consumePart(root, (await getIntervention(root, id))!.parts[0]!.id);
  await changePhase(root, id, 'in_progress', null);
  await changePhase(root, id, 'done', null);
  return id;
}

/** Facture de 20 000 FCFA : filtre posé + main-d'œuvre saisie au moment de facturer. */
async function invoiced(over: Partial<OpenInterventionInput> = {}) {
  const id = await finished(over);
  const invoice = await invoiceIntervention(root, id, [{ lineType: 'labor', description: 'Vidange', quantity: '1', unitPrice: 8_000n }]);
  return { id, invoice };
}

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Atelier facture', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Atelier facture')!.id;
  const productId = await saveProduct(root, {
    id: null, name: 'Filtre à huile fictif', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'FAC-FILTRE', barcode: null, label: null, price: 12_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  filter = (await getProductForEdit(root, productId))!.variants[0]!.id;
  await adjustStock(root, { variantId: filter, quantity: 50, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  const audit = toAuditActor(root);
  await updateSetting('billing.invoices_enabled', true, audit);
  await updateSetting('company.legal_name', 'Rapide Services Auto (test)', audit);
  await updateSetting('billing.legal_mentions', 'Mentions légales fictives de test.', audit);
  await updateSetting('payment.methods', { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: false }, audit);
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, [...SETTINGS]));
});

describe('facture d’atelier', () => {
  it('reprend la main-d’œuvre du devis et les pièces posées, une seule fois, travaux terminés', async () => {
    const validUntil = addDays(localDay(new Date()), 10);
    const { id: quoteId } = await createQuote(root, {
      customerId: null, contactName: 'Client devis facture', contactPhone: '+241 77 12 12 12', contactEmail: null, customerVehicleId: null,
      vehicleText: 'Toyota Prado', kind: 'workshop', requestId: null, appointmentId: null, validUntil,
    });
    await saveQuoteDraft(root, quoteId, {
      validUntil, notesToCustomer: null, lines: [
        { lineType: 'labor', description: 'Vidange et contrôle', quantity: '1.5', unitPrice: 10_000n, serviceId: null, variantId: null },
        { lineType: 'part', description: 'Filtre (devis)', quantity: '1', unitPrice: 11_000n, serviceId: null, variantId: filter },
        { lineType: 'discount', description: 'Remise fidélité', quantity: '1', unitPrice: 1_000n, serviceId: null, variantId: null },
      ],
    });
    await sendQuote(root, quoteId);
    await recordQuoteDecision(root, quoteId, 'accepted', 'counter', null);
    const { id } = await openIntervention(root, walkIn({ quoteId, contactName: null, contactPhone: null }));

    await expect(invoiceIntervention(root, id, [])).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await consumePart(root, (await getIntervention(root, id))!.parts[0]!.id);
    await changePhase(root, id, 'in_progress', null);
    await changePhase(root, id, 'done', null);

    const draft = (await getInvoiceDraft(root, id))!;
    expect(draft.lines.map((l) => [l.lineType, l.lineTotal])).toEqual([['labor', 15_000n], ['discount', -1_000n], ['part', 11_000n]]);
    expect(draft.totals).toEqual({ subtotal: 26_000n, discountTotal: 1_000n, grandTotal: 25_000n, net: 25_000n, tax: 0n, total: 25_000n }); // TVA désactivée
    expect(draft.tax).toEqual({ rateBps: null, pricesIncludeTax: false });

    await expect(invoiceIntervention(root, id, [{ lineType: 'fee', description: '', quantity: '1', unitPrice: 500n }])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const invoice = await invoiceIntervention(root, id, [{ lineType: 'fee', description: 'Recyclage huile', quantity: '1', unitPrice: 2_000n }]);
    expect(invoice.number).toMatch(/^FAC-\d{4}-\d{6}$/);
    await expect(invoiceIntervention(root, id, [])).rejects.toMatchObject({ code: 'CONFLICT' });

    const i = (await getIntervention(root, id))!;
    expect(i.invoice).toMatchObject({ grandTotal: 27_000n, paid: 0n, due: 27_000n });
    // Facturée et soldée : restitution sans motif.
    await collectInvoicePayment(root, invoice.id, 'cash_counter');
    await changePhase(root, id, 'ready', null);
    await changePhase(root, id, 'released', null);
  });

  it('encaisse le solde au comptoir : reçu lié à la facture, téléchargeable avec le lien de suivi', async () => {
    const { id, invoice } = await invoiced();
    const { amount, receiptId } = await collectInvoicePayment(root, invoice.id, 'cash_counter');
    expect(amount).toBe(20_000n);
    await expect(collectInvoicePayment(root, invoice.id, 'cash_counter')).rejects.toMatchObject({ code: 'CONFLICT' });

    const [receipt] = await getDb().select().from(receipts).where(eq(receipts.id, receiptId));
    expect(receipt!.snapshot).toMatchObject({ invoiceNumber: invoice.number, methodLabel: 'Espèces', orderNumber: null });
    expect(await documentOwner('receipt', receiptId)).toMatchObject({ orderId: null, interventionId: id });
    expect(await documentOwner('invoice', invoice.id)).toMatchObject({ interventionId: id });
    expect(await canAccessInterventionDocuments(id, { customerId: null, token: deriveToken('intervention', id) })).toBe(true);
    expect(await canAccessInterventionDocuments(id, { customerId: null, token: 'faux' })).toBe(false);
    expect((await renderDocument('receipt', receiptId))!.pdf.subarray(0, 5).toString()).toBe('%PDF-');

    const number = (await getIntervention(root, id))!.number;
    const seen = await getInterventionForCustomer(number, { customerId: null, token: deriveToken('intervention', id) });
    expect(seen!.invoice).toMatchObject({ number: invoice.number, due: 0n, paid: 20_000n });
    expect(seen!.invoice!.receipts).toHaveLength(1);
  });

  it('règle par Mobile Money : un seul paiement actif, reçu à la confirmation ; un échec permet de réessayer', async () => {
    const { invoice } = await invoiced();
    const failed = await startInvoicePayment(invoice.id, { phone: '24174345048', operator: 'AIRTEL_GAB', url: 'https://exemple.test/suivi' });
    expect(await checkPayment(failed.paymentId)).toBe('failed');
    const [notified] = await getDb().select().from(notifications)
      .where(and(eq(notifications.eventCode, 'payment.failed'), like(notifications.dedupeKey, `payment.failed:payment:${failed.paymentId}:failed:%`)));
    expect(notified).toBeDefined();

    const started = await startInvoicePayment(invoice.id, { phone: '+241 74 34 56 78', operator: 'AIRTEL_GAB', url: 'https://exemple.test/suivi' });
    expect(started.state).toBe('pending');
    await expect(startInvoicePayment(invoice.id, { phone: '24174345678', operator: 'AIRTEL_GAB', url: '' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const [payment] = await getDb().select().from(payments).where(eq(payments.id, started.paymentId));
    expect(payment).toMatchObject({ invoiceId: invoice.id, orderId: null, amount: 20_000n });

    expect(await checkPayment(started.paymentId)).toBe('completed');
    expect(await checkPayment(started.paymentId)).toBe('completed');
    const issued = await getDb().select().from(receipts).where(eq(receipts.paymentId, started.paymentId));
    expect(issued).toHaveLength(1);
    expect(issued[0]!.snapshot.invoiceNumber).toBe(invoice.number);
    await expect(startInvoicePayment(invoice.id, { phone: '24174345678', operator: 'AIRTEL_GAB', url: '' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});

describe('bon de commande du client', () => {
  it('le reprend sur la facture, le rend cherchable, puis le fige', async () => {
    const id = await finished({ contactName: 'Flotte BC Test', contactPhone: '+241 62 55 44 33', purchaseOrderNumber: 'BC-2026-118' });
    expect((await getIntervention(root, id))!.purchaseOrderNumber).toBe('BC-2026-118');
    await setInterventionPurchaseOrder(root, id, 'BC-2026-119');
    const invoice = await invoiceIntervention(root, id, []);
    const list = await listInvoices(root, { q: 'BC-2026-119' });
    expect(list.rows.map((r) => r.id)).toEqual([invoice.id]);
    expect(list.rows[0]!.purchaseOrderNumber).toBe('BC-2026-119');
    await expect(setInterventionPurchaseOrder(root, id, 'BC-AUTRE')).rejects.toMatchObject({ code: 'CONFLICT' });
    const pdf = await renderDocument('invoice', invoice.id);
    expect(pdf!.pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('impayés', () => {
  const day = (offset: number) => addDays(localDay(new Date()), offset);
  let id: string;
  let invoiceId: string;
  let number: string;
  let customerId: string;

  it('encaisse un acompte, puis refuse de restituer sans motif tant qu’il reste à payer', async () => {
    const opened = await invoiced({ contactPhone: '+241 62 11 22 33', contactName: 'Client à crédit' });
    ({ id } = opened);
    invoiceId = opened.invoice.id;
    number = opened.invoice.number;
    customerId = (await getIntervention(root, id))!.customerId;

    await expect(collectInvoicePayment(root, invoiceId, 'cash_counter', 25_000n)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await collectInvoicePayment(root, invoiceId, 'cash_counter', 5_000n)).toMatchObject({ amount: 5_000n, due: 15_000n });

    await changePhase(root, id, 'ready', null);
    await expect(changePhase(root, id, 'released', null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    // Refus : l'acompte saisi avec la restitution est annulé avec elle.
    await expect(changePhase(root, id, 'released', null, undefined, { payment: { amount: 1_000n, method: 'cash_counter' } })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await expect(changePhase(root, id, 'released', 'Paiera vendredi', undefined, { dueDate: day(-1) })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await getIntervention(root, id))!.invoice).toMatchObject({ paid: 5_000n, due: 15_000n });

    await changePhase(root, id, 'released', 'Paiera le solde vendredi', undefined, { dueDate: day(7), payment: { amount: 3_000n, method: 'card_terminal' } });
    const i = (await getIntervention(root, id))!;
    expect(i.phase).toBe('released');
    expect(i.invoice).toMatchObject({ paid: 8_000n, due: 12_000n, overdue: false });
    expect(i.invoice!.followup).toMatchObject({ dueDate: day(7), note: 'Paiera le solde vendredi', remindersSent: 0 });
    expect(i.invoice!.receipts).toHaveLength(2);
  });

  it('montre la dette du client, la synthèse du tableau de bord et les filtres des listes', async () => {
    expect(await customerDebts(customerId)).toMatchObject({ total: 12_000n, overdue: 0n, invoices: [{ number, due: 12_000n, dueDate: day(7), overdue: false }] });
    expect(await customerDebtTotal(customerId)).toBe(12_000n);
    expect((await debtSummary(root)).total).toBeGreaterThanOrEqual(12_000n);
    expect((await listInvoices(root, { q: number, status: 'unpaid' })).rows).toMatchObject([{ number, due: 12_000n, dueDate: day(7), overdue: false }]);
    expect((await listInvoices(root, { q: number, status: 'overdue' })).rows).toHaveLength(0);
    expect((await listCustomers(root, { q: 'Client à crédit', debtors: true })).rows).toMatchObject([{ id: customerId, debt: 12_000n }]);

    // Échéance dépassée.
    await getDb().update(invoiceFollowups).set({ dueDate: day(-2) }).where(eq(invoiceFollowups.invoiceId, invoiceId));
    expect((await listInvoices(root, { q: number, status: 'overdue' })).rows).toMatchObject([{ number, overdue: true }]);
    expect((await customerDebts(customerId)).overdue).toBe(12_000n);
    expect((await debtSummary(root)).overdueCount).toBeGreaterThanOrEqual(1);
  });

  it('relance à l’échéance puis à intervalle régulier, trois fois au plus, jamais une facture réglée', async () => {
    expect(await sendPaymentReminders()).toBe(0); // délai non réglé : aucune relance
    await updateSetting('billing.payment_reminder_days', 7, toAuditActor(root));
    expect(await sendPaymentReminders()).toBeGreaterThanOrEqual(1);
    expect((await invoiceFollowup(getDb(), invoiceId))!.remindersSent).toBe(1);
    const [sms] = await getDb().select().from(notifications).where(like(notifications.dedupeKey, `invoice.payment_reminder:invoice:${invoiceId}:reminder:1:%`));
    expect(sms?.payload).toMatchObject({ number, due: expect.stringContaining('12'), url: expect.stringContaining('/interventions/') });

    await sendPaymentReminders(); // même jour : rien de plus
    expect((await invoiceFollowup(getDb(), invoiceId))!.remindersSent).toBe(1);
    await expect(remindInvoiceNow(root, invoiceId)).rejects.toMatchObject({ code: 'CONFLICT' }); // relance trop récente

    const later = (days: number) => new Date(Date.now() + days * 86_400_000);
    await sendPaymentReminders(later(7));
    await sendPaymentReminders(later(7));
    await sendPaymentReminders(later(30));
    expect((await invoiceFollowup(getDb(), invoiceId))!.remindersSent).toBe(3);

    await collectInvoicePayment(root, invoiceId, 'cash_counter');
    expect((await customerDebts(customerId)).total).toBe(0n);
    await expect(remindInvoiceNow(root, invoiceId)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('paiements partiels d’une facture d’atelier', () => {
  it('reçus d’acompte avec la situation, demande Mobile Money du personnel pour une partie du solde', async () => {
    const { invoice } = await invoiced({ contactPhone: '+241 62 44 55 66', contactName: 'Client acomptes' });
    const grand = 20_000n;
    const first = await collectInvoicePayment(root, invoice.id, 'cash_counter', 5_000n);
    const [r1] = await getDb().select().from(receipts).where(eq(receipts.id, first.receiptId));
    expect(r1!.snapshot.balance).toEqual({ total: '20000', paidBefore: '0', remaining: '15000' });

    await expect(requestInvoiceMobileMoney(root, invoice.id, { phone: '+24174345678', operator: 'AIRTEL_GAB', amount: grand, url: 'https://exemple.test/suivi' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const started = await requestInvoiceMobileMoney(root, invoice.id, { phone: '+24174345678', operator: 'AIRTEL_GAB', amount: 2_000n, url: 'https://exemple.test/suivi' });
    expect(await checkPayment(started.paymentId)).toBe('completed');
    const [r2] = await getDb().select().from(receipts).innerJoin(payments, eq(payments.id, receipts.paymentId)).where(eq(payments.id, started.paymentId));
    expect(r2!.receipts.snapshot.balance).toEqual({ total: grand.toString(), paidBefore: '5000', remaining: (grand - 7_000n).toString() });
  });
});

describe('historique du véhicule', () => {
  it('liste les passages à l’atelier du véhicule, réservé à son propriétaire', async () => {
    const { id: first } = await openIntervention(root, walkIn({ contactPhone: '+241 66 01 02 03' }));
    const customerId = (await getIntervention(root, first))!.customerId;
    const vehicleId = await saveCustomerVehicle(customerId, null, {
      makeId: null, modelId: null, engineId: null, makeText: 'Isuzu', modelText: 'D-Max', year: 2020, fuel: 'diesel',
      registrationPlate: 'HIST-001', vin: null, nickname: null, mileage: null,
    });
    const { id, invoice } = await invoiced({ customerId, contactName: null, contactPhone: null, vehicleText: null, customerVehicleId: vehicleId });

    const history = (await vehicleHistory(vehicleId, { customerId }))!;
    expect(history.vehicle.label).toContain('Isuzu');
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]).toMatchObject({ id, mileageIn: 87_000, invoiceNumber: invoice.number, invoiceTotal: 20_000n });
    expect(history.entries[0]!.parts).toEqual([{ description: expect.stringContaining('Filtre'), quantity: 1 }]);
    expect(await vehicleHistory(vehicleId, { customerId: uuidv7() })).toBeNull();
    expect(await vehicleHistory(vehicleId, { actor: root })).not.toBeNull();
  });
});
