import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectInvoicePayment, documentOwner, renderDocument } from '@/modules/billing';
import { receipts } from '@/modules/billing/infra/schema';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { saveCustomerVehicle } from '@/modules/customers';
import { addDays, localDay } from '@/modules/garage';
import { adjustStock } from '@/modules/inventory';
import { notifications } from '@/modules/notifications/infra/schema';
import { payments } from '@/modules/payments/infra/schema';
import { createQuote, recordQuoteDecision, saveQuoteDraft, sendQuote } from '@/modules/quotes';
import { checkPayment, startInvoicePayment } from '@/modules/sales';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { deriveToken } from '@/platform/security/derive';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import {
  addPart, canAccessInterventionDocuments, changePhase, consumePart, getIntervention, getInterventionForCustomer, getInvoiceDraft, invoiceIntervention,
  openIntervention, vehicleHistory, type OpenInterventionInput,
} from './index';

const root = systemActor('test');
const SETTINGS = ['payment.methods', 'billing.invoices_enabled', 'company.legal_name', 'billing.legal_mentions'] as const;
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
    // Facturée : restitution sans motif.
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
