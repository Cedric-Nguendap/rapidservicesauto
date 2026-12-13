import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { adjustStock } from '@/modules/inventory';
import { evaluateCoupon, listCoupons } from '@/modules/pricing';
import { addToCart, completePickup, markReadyForPickup, placeOrder, refundOrder, startPreparing } from '@/modules/sales';
import { orders } from '@/modules/sales/infra/schema';
import { auditLogs } from '@/platform/audit/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { deriveCode } from '@/platform/security/derive';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { adjustPoints, loyaltySummary, redeemPoints } from './index';

const root = systemActor('test');
const SETTINGS = ['payment.methods', 'loyalty.enabled', 'loyalty.spend_per_point', 'loyalty.point_value', 'loyalty.min_redeem_points', 'loyalty.voucher_days'];
let variantId: string;

/** Commande retirée et payée au comptoir : quantité × 10 000 FCFA. */
async function completedOrder(quantity: number) {
  const { token } = await addToCart({ customerId: null, token: null }, variantId, quantity);
  const order = await placeOrder({ customerId: null, token: token! }, {
    contactName: 'Client Fidèle', contactPhone: `+2417700${Math.floor(1000 + Math.random() * 8999)}`, contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
    saveAddress: false, paymentMethod: 'cash_counter', customerNote: null,
  }, { userId: null });
  await startPreparing(root, order.id);
  await markReadyForPickup(root, order.id);
  await completePickup(root, order.id, { code: deriveCode('pickup', order.id), collect: 'cash_counter' });
  const [row] = await getDb().select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, order.id));
  return { ...order, customerId: row!.customerId };
}

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Fidélité', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Fidélité')!.id;
  const id = await saveProduct(root, {
    id: null, name: 'Batterie fidélité', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'FID-BATTERIE', barcode: null, label: null, price: 10_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 30, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, SETTINGS));
});

describe('programme de fidélité', () => {
  it('aucun point tant que le programme est désactivé ou incomplet', async () => {
    const order = await completedOrder(1);
    await updateSetting('loyalty.enabled', true, toAuditActor(root));
    // Valeurs métier non renseignées : programme inactif.
    expect(await loyaltySummary(order.customerId)).toMatchObject({ balance: 0, rules: null });
    await expect(redeemPoints(order.customerId, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('gagne à la remise, retire au remboursement, convertit en bon personnel', async () => {
    const actor = toAuditActor(root);
    await updateSetting('loyalty.enabled', true, actor);
    await updateSetting('loyalty.spend_per_point', 1_000, actor);
    await updateSetting('loyalty.point_value', 10, actor);
    await updateSetting('loyalty.min_redeem_points', 5, actor);
    await updateSetting('loyalty.voucher_days', 30, actor);

    const order = await completedOrder(3);
    expect((await loyaltySummary(order.customerId)).balance).toBe(30);

    await refundOrder(root, order.id, { amount: 10_000n, reason: 'Article rendu' });
    const afterRefund = await loyaltySummary(order.customerId);
    expect(afterRefund.balance).toBe(20);
    expect(afterRefund.value).toBe(200n);
    expect(afterRefund.history.map((h) => h.type)).toEqual(['reverse', 'earn']);

    await expect(redeemPoints(order.customerId, 3)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(redeemPoints(order.customerId, 25)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const voucher = await redeemPoints(order.customerId, 20);
    expect(voucher.code).toMatch(/^FID-[A-Z2-9]{8}$/);
    expect(voucher.amount).toBe(200n);
    expect(voucher.endsAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const summary = await loyaltySummary(order.customerId);
    expect(summary.balance).toBe(0);
    expect(summary.vouchers).toEqual([expect.objectContaining({ code: voucher.code, value: 200 })]);
    // Bon personnel : refusé à un autre client, accepté pour son titulaire.
    const context = { eligibleSubtotal: 10_000n, subtotal: 10_000n };
    expect(await evaluateCoupon(voucher.code, { customerId: null, ...context })).toMatchObject({ ok: false });
    expect(await evaluateCoupon(voucher.code, { customerId: order.customerId, ...context })).toMatchObject({ ok: true, discount: 200n });
    // Les bons personnels n'encombrent pas la liste des codes promo.
    expect((await listCoupons(systemActor('test'))).some((c) => c.code === voucher.code)).toBe(false);

    // Remboursement total après conversion : le solde ne devient jamais négatif.
    await refundOrder(root, order.id, { amount: 20_000n, reason: 'Reste rendu' });
    expect((await loyaltySummary(order.customerId)).balance).toBe(0);
  });

  it('ajustement manuel motivé et audité, sans solde négatif', async () => {
    const order = await completedOrder(1);
    const balance = (await loyaltySummary(order.customerId)).balance;
    await expect(adjustPoints(root, order.customerId, -(balance + 1), 'Erreur')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(adjustPoints(root, order.customerId, 5, ' ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await adjustPoints(root, order.customerId, 5, 'Geste commercial');
    expect((await loyaltySummary(order.customerId)).balance).toBe(balance + 5);
    const audit = await getDb().select().from(auditLogs).where(eq(auditLogs.entityId, order.customerId));
    expect(audit.map((a) => a.action)).toContain('loyalty.adjusted');
  });
});
