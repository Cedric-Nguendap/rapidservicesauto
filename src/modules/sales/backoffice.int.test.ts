import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listOrderDocuments } from '@/modules/billing';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { saveCustomer } from '@/modules/customers';
import { adjustStock } from '@/modules/inventory';
import { inventoryItems } from '@/modules/inventory/infra/schema';
import { notifications } from '@/modules/notifications/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { listOrders, placeBackofficeOrder, searchSellableVariants, setOrderPurchaseOrder, type BackofficeOrderInput } from './index';
import { orders } from './infra/schema';

const root = systemActor('test');
const clerk: Actor = { type: 'user', userId: null as unknown as string, name: 'Vendeur', isStaff: true, permissions: new Set(['orders.manage']) };
let stocked: string;
let onOrder: string;

const make = async (sku: string, availability: 'stock' | 'on_order', stock: number, categoryId: string) => {
  const id = await saveProduct(root, {
    id: null, name: `Comptoir ${sku}`, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price: 8_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability, leadTimeDays: availability === 'on_order' ? 3 : null, lowStockThreshold: null, weightG: null }],
  });
  const variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  if (stock) await adjustStock(root, { variantId, quantity: stock, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  return variantId;
};

const base = (over: Partial<BackofficeOrderInput> = {}): BackofficeOrderInput => ({
  customerId: null, contactName: 'Client comptoir', contactPhone: '+24177888999', contactEmail: null,
  lines: [{ variantId: stocked, quantity: 2 }], paymentMethod: 'cash_counter', collect: null, handOver: false, note: null, ...over,
});

const stockOf = async (variantId: string) => (await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId)))[0]!;

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Comptoir', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Comptoir')!.id;
  stocked = await make('CPT-STOCK', 'stock', 10, categoryId);
  onOrder = await make('CPT-COMMANDE', 'on_order', 0, categoryId);
  await updateSetting('payment.methods', { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['payment.methods']));
});

describe('commande saisie au back-office', () => {
  it('trouve les articles par nom ou SKU avec leur prix', async () => {
    const rows = await searchSellableVariants(root, 'cpt-stock');
    expect(rows.map((r) => [r.sku, r.price, r.available])).toEqual([['CPT-STOCK', 8_000n, 10]]);
    expect(await searchSellableVariants(root, 'c')).toEqual([]);
  });

  it('vente au comptoir : encaissée, remise, stock sorti, reçu émis, sans SMS intermédiaire', async () => {
    const before = await stockOf(stocked);
    const { id } = await placeBackofficeOrder(root, base({ collect: 'cash_counter', handOver: true }));
    const [order] = await getDb().select().from(orders).where(eq(orders.id, id));
    expect([order!.status, order!.paymentStatus, order!.source, order!.amountPaid]).toEqual(['completed', 'paid', 'backoffice', 16_000n]);
    const after = await stockOf(stocked);
    expect(after.onHand).toBe(before.onHand - 2);
    expect(after.reserved).toBe(before.reserved);
    expect((await listOrderDocuments(id)).receipts).toHaveLength(1);
    const sent = await getDb().select({ event: notifications.eventCode }).from(notifications).where(and(eq(notifications.recipient, '+24177888999')));
    expect(sent.map((n) => n.event)).not.toContain('order.ready');
    expect(sent.map((n) => n.event)).not.toContain('order.placed');
  });

  it('commande téléphonique pour un client existant : confirmée, stock réservé, à encaisser au retrait', async () => {
    const customerId = await saveCustomer(root, { id: null, type: 'individual', name: 'Client fidèle', companyName: null, taxId: null, tradeRegister: null, email: null, phone: '+24166554433', internalNotes: null, source: 'counter' });
    const { id } = await placeBackofficeOrder(root, base({ customerId, contactName: null, contactPhone: null, lines: [{ variantId: stocked, quantity: 1 }, { variantId: stocked, quantity: 1 }, { variantId: onOrder, quantity: 1 }] }));
    const [order] = await getDb().select().from(orders).where(eq(orders.id, id));
    expect([order!.status, order!.paymentStatus, order!.customerId, order!.contactPhone, order!.grandTotal]).toEqual(['confirmed', 'unpaid', customerId, '+24166554433', 24_000n]);
  });

  it('garde le bon de commande du client et le retrouve par la recherche', async () => {
    const { id } = await placeBackofficeOrder(root, base({ purchaseOrderNumber: 'BC-FLOTTE-77', lines: [{ variantId: stocked, quantity: 1 }] }));
    expect((await getDb().select().from(orders).where(eq(orders.id, id)))[0]!.purchaseOrderNumber).toBe('BC-FLOTTE-77');
    expect((await listOrders(root, { tab: 'toutes', q: 'FLOTTE-77' })).rows.map((r) => r.id)).toEqual([id]);
    await setOrderPurchaseOrder(root, id, 'BC-FLOTTE-78');
    expect((await getDb().select().from(orders).where(eq(orders.id, id)))[0]!.purchaseOrderNumber).toBe('BC-FLOTTE-78');
    await expect(setOrderPurchaseOrder(clerk, id, null)).resolves.toBeUndefined();
  });

  it('acompte à la commande : articles gardés au garage jusqu’au solde', async () => {
    const { id } = await placeBackofficeOrder(root, base({ lines: [{ variantId: stocked, quantity: 1 }], collect: 'cash_counter', collectAmount: 1_000n }));
    const row = (await getDb().select().from(orders).where(eq(orders.id, id)))[0]!;
    expect(row).toMatchObject({ status: 'confirmed', paymentStatus: 'unpaid', amountPaid: 1_000n, reservedUntil: null });
    expect((await listOrderDocuments(id)).receipts.map((r) => r.amount)).toEqual([1_000n]);
    await expect(placeBackofficeOrder(root, base({ lines: [{ variantId: stocked, quantity: 1 }], collect: 'cash_counter', collectAmount: 1_000n, handOver: true }))).rejects.toThrow(/totalité/);
  });

  it('Mobile Money : commande en attente de paiement, rien à encaisser au comptoir', async () => {
    const { id } = await placeBackofficeOrder(root, base({ paymentMethod: 'mobile_money_online' }));
    expect((await getDb().select({ s: orders.status }).from(orders).where(eq(orders.id, id)))[0]!.s).toBe('pending_payment');
    await expect(placeBackofficeOrder(root, base({ paymentMethod: 'mobile_money_online', collect: 'cash_counter' }))).rejects.toThrow(/lien/);
  });

  it('refuse les cas incohérents et les droits insuffisants', async () => {
    await expect(placeBackofficeOrder(root, base({ handOver: true }))).rejects.toThrow(/encaissée/);
    await expect(placeBackofficeOrder(root, base({ lines: [{ variantId: onOrder, quantity: 1 }], collect: 'cash_counter', handOver: true }))).rejects.toThrow(/sur commande/);
    await expect(placeBackofficeOrder(root, base({ lines: [{ variantId: stocked, quantity: 500 }] }))).rejects.toThrow(/stock insuffisant/);
    await expect(placeBackofficeOrder(root, base({ contactPhone: null }))).rejects.toThrow(/téléphone/);
    await expect(placeBackofficeOrder(clerk, base({ collect: 'cash_counter' }))).rejects.toThrow();
    await expect(placeBackofficeOrder(root, base({ lines: [] }))).rejects.toThrow(/au moins un article/);
  });
});
