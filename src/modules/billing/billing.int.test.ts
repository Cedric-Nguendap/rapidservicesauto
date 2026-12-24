import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { addToCart, collectPayment, invoiceOrder, placeOrder, canAccessOrderDocuments, orderAccessToken } from '@/modules/sales';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { documentOwner, issueCreditNote, listInvoices, listOrderDocuments, renderDocument } from './index';
import { orders } from '@/modules/sales/infra/schema';
import { invoices } from './infra/schema';

const root = systemActor('test');
const cashier: Actor = { type: 'user', userId: null as unknown as string, name: 'Caisse', isStaff: true, permissions: new Set(['payments.collect', 'invoices.read']) };
const SETTINGS = ['payment.methods', 'billing.invoices_enabled', 'company.legal_name', 'billing.legal_mentions', 'billing.vat_enabled', 'billing.vat_rate'] as const;
let variantId: string;

async function paidOrder(quantity: number) {
  const { token } = await addToCart({ customerId: null, token: null }, variantId, quantity);
  const order = await placeOrder({ customerId: null, token: token ?? null }, {
    contactName: 'Client Facture', contactPhone: '+24177555111', contactEmail: 'facture@exemple.test', fulfillmentMethod: 'pickup', zoneId: null, address: null,
    saveAddress: false, paymentMethod: 'cash_counter', customerNote: null,
  }, { userId: null });
  await collectPayment(root, order.id, 'cash_counter');
  const [row] = await getDb().select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, order.id));
  return { ...order, customerId: row!.customerId };
}

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Facturation', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Facturation')!.id;
  const productId = await saveProduct(root, {
    id: null, name: 'Disque de frein fictif', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'BIL-DISQUE', barcode: null, label: 'Avant', price: 11_800n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: 3000 }],
  });
  variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 20, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, [...SETTINGS]));
});

describe('reçus, factures et avoirs', () => {
  it('émet un reçu à chaque paiement, téléchargeable par le client et le personnel autorisé', async () => {
    const order = await paidOrder(1);
    const docs = await listOrderDocuments(order.id);
    expect(docs.receipts).toHaveLength(1);
    expect(docs.receipts[0]!.number).toMatch(/^REC-\d{4}-\d{6}$/);
    expect(docs.receipts[0]!.amount).toBe(11_800n);
    expect(docs.invoice).toBeNull();

    expect(await documentOwner('receipt', docs.receipts[0]!.id)).toEqual({ orderId: order.id, interventionId: null, customerId: order.customerId });
    expect(await canAccessOrderDocuments(order.id, { customerId: null, token: orderAccessToken(order.id) })).toBe(true);
    expect(await canAccessOrderDocuments(order.id, { customerId: null, token: 'faux' })).toBe(false);
    expect(await canAccessOrderDocuments(order.id, { customerId: order.customerId, token: null })).toBe(true);

    const pdf = await renderDocument('receipt', docs.receipts[0]!.id);
    expect(pdf!.filename).toBe(`${docs.receipts[0]!.number}.pdf`);
    expect(pdf!.pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('refuse la facture tant que la facturation n’est pas activée et configurée', async () => {
    const order = await paidOrder(1);
    await expect(invoiceOrder(root, order.id)).rejects.toThrow(/pas activée/);
    await updateSetting('billing.invoices_enabled', true, toAuditActor(root));
    await expect(invoiceOrder(root, order.id)).rejects.toThrow(/raison sociale et les mentions/);
    await expect(invoiceOrder(cashier, order.id)).rejects.toThrow();
  });

  it('sans TVA, facture le prix saisi', async () => {
    const audit = toAuditActor(root);
    await updateSetting('billing.invoices_enabled', true, audit);
    await updateSetting('company.legal_name', 'Rapide Services Auto (test)', audit);
    await updateSetting('billing.legal_mentions', 'Mentions légales fictives de test.', audit);
    await updateSetting('billing.vat_rate', 18, audit); // taux renseigné, TVA désactivée : rien n'est ajouté

    const order = await paidOrder(1);
    const [placed] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(placed).toMatchObject({ grandTotal: 11_800n, taxIncluded: 0n, taxRateBps: null, pricesIncludeTax: false });
    const [invoice] = await getDb().select().from(invoices).where(eq(invoices.id, await invoiceOrder(root, order.id)));
    expect(invoice).toMatchObject({ grandTotal: 11_800n, taxTotal: 0n, taxRateBps: null, pricesIncludeTax: false });
  });

  it('avec la TVA, l’ajoute à la commande et à la facture, une seule fois, puis limite les avoirs', async () => {
    const audit = toAuditActor(root);
    await updateSetting('billing.vat_enabled', true, audit);

    const order = await paidOrder(2);
    const [placed] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    // 2 × 11 800 HT = 23 600 ; TVA 18 % = 4 248 ; le client paie 27 848.
    expect(placed).toMatchObject({ subtotal: 23_600n, taxIncluded: 4_248n, grandTotal: 27_848n, amountPaid: 27_848n, taxRateBps: 1800, pricesIncludeTax: false });
    const invoiceId = await invoiceOrder(root, order.id);
    await expect(invoiceOrder(root, order.id)).rejects.toThrow(/déjà la facture/);

    const [invoice] = await getDb().select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(invoice!.number).toMatch(/^FAC-\d{4}-\d{6}$/);
    expect(invoice).toMatchObject({ subtotal: 23_600n, grandTotal: 27_848n, taxTotal: 4_248n, taxRateBps: 1800, pricesIncludeTax: false });
    expect(invoice!.billTo.name).toBe('Client Facture');
    expect(invoice!.seller.legalName).toBe('Rapide Services Auto (test)');

    await expect(issueCreditNote(root, invoiceId, { amount: 30_000n, reason: 'Trop' })).rejects.toThrow(/entre 1 et 27\s848/);
    await issueCreditNote(root, invoiceId, { amount: 11_800n, reason: 'Retour d’un disque' });
    await expect(issueCreditNote(root, invoiceId, { amount: 16_049n, reason: 'Trop' })).rejects.toThrow(/entre 1 et 16\s048/);
    const docs = await listOrderDocuments(order.id);
    expect(docs.invoice!.credited).toBe(11_800n);
    expect(docs.creditNotes[0]!.number).toMatch(/^AV-\d{4}-\d{6}$/);

    const listed = await listInvoices(cashier, { q: invoice!.number });
    expect(listed.rows.map((r) => [r.number, r.credited])).toEqual([[invoice!.number, 11_800n]]);

    for (const [kind, id] of [['invoice', invoiceId], ['credit_note', docs.creditNotes[0]!.id]] as const) {
      expect((await renderDocument(kind, id))!.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('interdit toute modification ou suppression d’un document émis', async () => {
    const [invoice] = await getDb().select({ id: invoices.id }).from(invoices).limit(1);
    await expect(getDb().execute(sql`update invoices set grand_total = 1 where id = ${invoice!.id}`)).rejects.toThrow();
    await expect(getDb().execute(sql`delete from receipts`)).rejects.toThrow();
  });
});
