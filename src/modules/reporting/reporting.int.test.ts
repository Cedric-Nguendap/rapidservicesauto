import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock, listStock } from '@/modules/inventory';
import { addToCart, collectPayment, placeOrder } from '@/modules/sales';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { exportReport, getDashboard, getFinanceSummary, getNavCounters, REPORTS, type ReportCode } from './index';

const root = systemActor('test');
const seller: Actor = { type: 'user', userId: null as unknown as string, name: 'Vendeur', isStaff: true, permissions: new Set(['dashboard.read', 'orders.read']) };
let variantId: string;
let categoryId: string;

const product = async (sku: string, price: bigint, stock: number, threshold: number | null) => {
  const id = await saveProduct(root, {
    id: null, name: `Produit ${sku}`, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: threshold, weightG: null }],
  });
  const vid = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId: vid, quantity: stock, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  return vid;
};

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Tableau de bord', icon: null, description: null, position: 0, isActive: true });
  categoryId = (await getCategoryTree()).find((c) => c.name === 'Tableau de bord')!.id;
  variantId = await product('DASH-1', 25_000n, 20, null);
  await product('DASH-LOW-1', 1_000n, 1, 5);
  await product('DASH-LOW-2', 1_000n, 2, 5);
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['payment.methods']));
});

describe('tableau de bord', () => {
  it('compte toutes les alertes de stock, quelle que soit la taille de page', async () => {
    const all = await listStock(root, { filter: 'low', pageSize: 50 });
    const one = await listStock(root, { filter: 'low', pageSize: 1 });
    expect(all.total).toBeGreaterThanOrEqual(2);
    expect(one.total).toBe(all.total);
    expect(one.rows).toHaveLength(1);
  });

  it('additionne les encaissements, les commandes et les familles de la période', async () => {
    const before = await getDashboard(root, '30j');
    const { token } = await addToCart({ customerId: null, token: null }, variantId, 2);
    const order = await placeOrder({ customerId: null, token: token ?? null }, {
      contactName: 'Client Tableau', contactPhone: '+24177666111', contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
      saveAddress: false, paymentMethod: 'cash_counter', customerNote: null,
    }, { userId: null });
    const middle = await getDashboard(root, '30j');
    expect(middle.statuses!.confirmedUnpaid).toBe(before.statuses!.confirmedUnpaid + 1);
    expect(middle.statuses!.toCollect).toBe(before.statuses!.toCollect + 1);

    await collectPayment(root, order.id, 'cash_counter');
    const after = await getDashboard(root, '30j');
    expect(after.revenue!.amount - before.revenue!.amount).toBe(50_000n);
    expect(after.orders.count).toBe(before.orders.count + 1);
    expect(after.statuses!.confirmedPaid).toBe(before.statuses!.confirmedPaid + 1);
    expect(after.weeks!).toHaveLength(12);
    expect(after.weeks!.at(-1)!.amount - before.weeks!.at(-1)!.amount).toBe(50_000n);
    expect(after.byCategory!.rows.find((c) => c.name === 'Tableau de bord')!.amount).toBeGreaterThanOrEqual(50_000n);
    expect(after.latest![0]!.amount).toBe(50_000n);
  });

  it('ne montre que les indicateurs et compteurs autorisés', async () => {
    const d = await getDashboard(seller, '7j');
    expect(d.revenue).toBeNull();
    expect(d.weeks).toBeNull();
    expect(d.stock).toBeNull();
    expect(d.statuses).not.toBeNull();
    expect(Object.keys(await getNavCounters(seller))).toEqual([]); // Peut consulter les commandes, pas les traiter.
    expect(Object.keys(await getNavCounters({ ...seller, permissions: new Set([...seller.permissions, 'orders.manage']) }))).toEqual(['orders', 'returns']);
    const counters = await getNavCounters(root);
    expect(counters.stock).toBe((await listStock(root, { filter: 'low' })).total);
    await expect(getDashboard({ ...seller, permissions: new Set(['orders.read']) }, '7j')).rejects.toThrow();
  });

  it('résume la période et exporte chaque rapport en CSV et Excel', async () => {
    const range = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 60_000) };
    const summary = await getFinanceSummary(root, range);
    expect(summary.collected).toBeGreaterThanOrEqual(50_000n);
    expect(summary.net).toBe(summary.collected - summary.refunded.amount);
    expect(summary.byMethod.find((m) => m.method === 'cash_counter')!.amount).toBeGreaterThanOrEqual(50_000n);

    const csv = (await exportReport(root, 'commandes', range, 'csv')).toString('utf8');
    expect(csv.split('\r\n')[0]).toContain('Numéro;Date;Origine;Client');
    expect(csv).toContain('Client Tableau');
    expect((await exportReport(root, 'lignes', range, 'csv')).toString('utf8')).toContain('DASH-1');
    for (const code of Object.keys(REPORTS) as ReportCode[]) {
      const xlsx = await exportReport(root, code, range, 'xlsx');
      expect(xlsx.subarray(0, 2).toString()).toBe('PK');
    }
  });

  it('protège les rapports financiers et borne la période', async () => {
    const range = { from: new Date(Date.now() - 86_400_000), to: new Date() };
    await expect(getFinanceSummary(seller, range)).rejects.toThrow();
    await expect(exportReport(seller, 'paiements', range, 'csv')).rejects.toThrow();
    await expect(getFinanceSummary(root, { from: range.to, to: range.from })).rejects.toThrow(/fin/);
    await expect(exportReport(root, 'commandes', { from: new Date(Date.now() - 400 * 86_400_000), to: new Date() }, 'csv')).rejects.toThrow(/366/);
  });
});
