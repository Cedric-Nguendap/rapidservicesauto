import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { inventoryItems, stockMovements } from '@/modules/inventory/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, type Actor } from '@/platform/rbac';
import {
  cancelPurchaseOrder, closePurchaseOrder, createPurchaseOrder, draftFromSuggestions, getPurchaseOrder, getSupplier, listPurchaseOrders, receivePurchaseOrder, renderGoodsReceiptPdf, renderPurchaseOrderPdf,
  reorderSuggestions, savePurchaseOrderDraft, saveSupplier, sendPurchaseOrder, type SupplierInput,
} from './index';

const root = systemActor('test');
const reader: Actor = { type: 'user', userId: null as unknown as string, name: 'Lecture', isStaff: true, permissions: new Set(['purchasing.read']) };
let oil: string;
let belt: string;

const supplier = (over: Partial<SupplierInput> = {}): SupplierInput => ({
  id: null, code: 'test', name: 'Fournisseur fictif', contactName: null, phone: null, email: null, address: null, taxId: null,
  paymentTerms: '30 jours', leadTimeDays: 5, notes: null, isActive: true, ...over,
});

async function variant(sku: string, threshold: number | null, categoryId: string) {
  const id = await saveProduct(root, {
    id: null, name: `Achat ${sku}`, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price: 20_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: threshold, weightG: null }],
  });
  return (await getProductForEdit(root, id))!.variants[0]!.id;
}
const onHand = async (variantId: string) => (await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId)))[0]?.onHand ?? 0;

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Achats', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Achats')!.id;
  oil = await variant('ACH-HUILE', 5, categoryId);
  belt = await variant('ACH-COURROIE', null, categoryId);
  await adjustStock(root, { variantId: oil, quantity: 1, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
});

describe('fournisseurs et achats', () => {
  it('code fournisseur unique, normalisé ; lecture seule sans le droit de gérer', async () => {
    const id = await saveSupplier(root, supplier({ code: ' lbv pieces ' }));
    expect((await getSupplier(root, id))!.code).toBe('LBV-PIECES');
    await expect(saveSupplier(root, supplier({ code: 'LBV-PIECES', name: 'Doublon' }))).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(saveSupplier(reader, supplier({ code: 'AUTRE' }))).rejects.toThrow();
    expect(await getSupplier(reader, id)).not.toBeNull();
  });

  it('brouillon, envoi, réceptions partielles : stock au coût d’achat, une seule fois, dernier prix mémorisé', async () => {
    const supplierId = await saveSupplier(root, supplier({ code: 'RECEP' }));
    const { id, number } = await createPurchaseOrder(root, supplierId);
    expect(number).toMatch(/^BC-\d{4}-\d{6}$/);
    await expect(sendPurchaseOrder(root, id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await savePurchaseOrderDraft(root, id, {
      expectedAt: null, notes: 'Livraison au garage', lines: [{ variantId: oil, quantity: 10, unitCost: 4_500n }, { variantId: belt, quantity: 2, unitCost: 9_000n }],
    });
    expect((await getPurchaseOrder(root, id))!.totalAmount).toBe(63_000n);
    await expect(receivePurchaseOrder(root, id, { quantities: new Map(), notes: null })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await sendPurchaseOrder(root, id);
    await expect(savePurchaseOrderDraft(root, id, { expectedAt: null, notes: null, lines: [] })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    const po = (await getPurchaseOrder(root, id))!;
    const oilLine = po.lines.find((l) => l.variantId === oil)!;
    const beltLine = po.lines.find((l) => l.variantId === belt)!;
    await expect(receivePurchaseOrder(root, id, { quantities: new Map([[oilLine.id, 11]]), notes: null })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const first = await receivePurchaseOrder(root, id, { quantities: new Map([[oilLine.id, 6]]), notes: 'Carton abîmé' });
    expect(first.number).toMatch(/^BR-\d{4}-\d{6}$/);
    expect(await onHand(oil)).toBe(7);
    expect((await getPurchaseOrder(root, id))!.status).toBe('partially_received');
    const movements = await getDb().select().from(stockMovements).where(eq(stockMovements.reference, first.number));
    expect(movements).toEqual([expect.objectContaining({ type: 'purchase_receipt', quantity: 6, unitCost: 4_500n })]);

    await receivePurchaseOrder(root, id, { quantities: new Map([[oilLine.id, 4], [beltLine.id, 2]]), notes: null });
    const done = (await getPurchaseOrder(root, id))!;
    expect(done.status).toBe('received');
    expect(done.receipts).toHaveLength(2);
    // Bon de réception en PDF pour chaque arrivage ; refusé sans le droit des achats.
    const receiptPdf = await renderGoodsReceiptPdf(reader, done.receipts[0]!.id);
    expect(receiptPdf?.filename).toBe(`${first.number}.pdf`);
    expect(receiptPdf!.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await renderGoodsReceiptPdf(reader, uuidv7())).toBeNull();
    await expect(renderGoodsReceiptPdf({ ...reader, permissions: new Set(['orders.read']) }, done.receipts[0]!.id)).rejects.toThrow();
    expect(await onHand(oil)).toBe(11);
    expect(await onHand(belt)).toBe(2);
    await expect(receivePurchaseOrder(root, id, { quantities: new Map([[oilLine.id, 1]]), notes: null })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect((await getSupplier(root, supplierId))!.items.find((i) => i.variantId === oil)).toMatchObject({ lastUnitCost: 4_500n });
  });

  it('bon de commande en PDF, à transmettre au fournisseur ; réservé au personnel des achats', async () => {
    const supplierId = await saveSupplier(root, supplier({ code: 'PDF', name: 'Pièces Équateur', contactName: 'Mme Nzé', email: 'achats@example.test' }));
    const { id, number } = await createPurchaseOrder(root, supplierId);
    await savePurchaseOrderDraft(root, id, { expectedAt: '2027-01-15', notes: 'Livrer avant midi', lines: [{ variantId: belt, quantity: 3, unitCost: 9_000n }] });
    const doc = await renderPurchaseOrderPdf(reader, id);
    expect(doc?.filename).toBe(`${number}.pdf`);
    expect(doc!.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(doc!.pdf.length).toBeGreaterThan(2_000);
    expect(await renderPurchaseOrderPdf(reader, uuidv7())).toBeNull();
    const cashier: Actor = { ...reader, permissions: new Set(['orders.read']) };
    await expect(renderPurchaseOrderPdf(cashier, id)).rejects.toThrow();
  });

  it('annule sans réception, clôture une livraison incomplète avec motif', async () => {
    const supplierId = await saveSupplier(root, supplier({ code: 'CLOT' }));
    const a = await createPurchaseOrder(root, supplierId, [{ variantId: belt, quantity: 3, unitCost: 8_000n }]);
    await expect(cancelPurchaseOrder(root, a.id, ' ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await cancelPurchaseOrder(root, a.id, 'Erreur de saisie');
    expect((await listPurchaseOrders(root, { view: 'annules' })).rows.map((r) => r.id)).toContain(a.id);

    const b = await createPurchaseOrder(root, supplierId, [{ variantId: belt, quantity: 3, unitCost: 8_000n }]);
    await sendPurchaseOrder(root, b.id);
    const line = (await getPurchaseOrder(root, b.id))!.lines[0]!;
    await receivePurchaseOrder(root, b.id, { quantities: new Map([[line.id, 1]]), notes: null });
    await expect(cancelPurchaseOrder(root, b.id, 'Trop tard')).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await closePurchaseOrder(root, b.id, 'Fin de série chez le fournisseur');
    expect((await getPurchaseOrder(root, b.id))!).toMatchObject({ status: 'received', closingNote: 'Fin de série chez le fournisseur' });
  });

  it('propose de réapprovisionner les articles sous le seuil, chez le dernier fournisseur, moins ce qui est en commande', async () => {
    // Huile : 11 en stock, seuil 5 → hors alerte. On la fait passer sous le seuil.
    await adjustStock(root, { variantId: oil, quantity: -9, type: 'adjustment', reason: 'test', unitCost: null, requestId: uuidv7() });
    const suggestions = await reorderSuggestions(root);
    const item = suggestions.groups.flatMap((g) => g.items).find((i) => i.variantId === oil)!;
    expect(item).toMatchObject({ available: 2, threshold: 5, incoming: 0, suggested: 8, lastUnitCost: 4_500n });

    const draft = await draftFromSuggestions(root, item.supplier!.supplierId);
    expect((await getPurchaseOrder(root, draft.id))!.lines).toEqual([expect.objectContaining({ variantId: oil, quantityOrdered: 8, unitCost: 4_500n })]);
    const again = (await reorderSuggestions(root)).groups.flatMap((g) => g.items).find((i) => i.variantId === oil)!;
    expect(again).toMatchObject({ incoming: 8, suggested: 0 });
    await expect(draftFromSuggestions(root, item.supplier!.supplierId)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});
