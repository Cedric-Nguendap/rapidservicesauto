import { beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { systemActor } from '@/platform/rbac';
import { evaluateCoupon, findProductIdsBySkus, listCoupons, listPromotions, priceLines, saveCoupon, savePromotion } from './index';

const root = systemActor('test');
const hour = 3_600_000;
let categoryId: string;
let variantId: string;
let productId: string;

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Promo test', icon: null, description: null, position: 0, isActive: true });
  categoryId = (await getCategoryTree()).find((c) => c.name === 'Promo test')!.id;
  productId = await saveProduct(root, {
    id: null, name: 'Article promo', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'PROMO-001', barcode: null, label: null, price: 10_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'on_order', leadTimeDays: 3, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
});

const price = async () => (await priceLines([{ variantId, quantity: 1 }]))[0]!.unitPrice;

describe('promotions et codes promo', () => {
  it('applique la meilleure promotion active de la catégorie, pas celle programmée', async () => {
    await savePromotion(root, { id: null, name: '−15 % catégorie', type: 'percentage', value: 1500, scope: 'category', targetIds: [categoryId], startsAt: new Date(Date.now() - hour), endsAt: null, isActive: true });
    await savePromotion(root, { id: null, name: 'Future', type: 'percentage', value: 5000, scope: 'all', targetIds: [], startsAt: new Date(Date.now() + hour), endsAt: null, isActive: true });
    expect(await price()).toBe(8_500n);
    const fixed = await savePromotion(root, { id: null, name: '−2 000 sur le produit', type: 'fixed_amount', value: 2000, scope: 'product', targetIds: [productId], startsAt: new Date(Date.now() - hour), endsAt: null, isActive: true });
    expect(await price()).toBe(8_000n);
    await savePromotion(root, { id: fixed, name: '−2 000 sur le produit', type: 'fixed_amount', value: 2000, scope: 'product', targetIds: [productId], startsAt: new Date(Date.now() - hour), endsAt: null, isActive: false });
    expect(await price()).toBe(8_500n);
    const listed = await listPromotions(root);
    expect(listed.find((p) => p.name === 'Future')!.status).toBe('scheduled');
    expect(listed.find((p) => p.name === '−15 % catégorie')!.targets[0]!.label).toBe('Promo test');
  });

  it('refuse une promotion sans cible ou incohérente', async () => {
    await expect(savePromotion(root, { id: null, name: 'Vide', type: 'percentage', value: 1000, scope: 'brand', targetIds: [], startsAt: new Date(), endsAt: null, isActive: true })).rejects.toThrow(/cible/);
    await expect(savePromotion(root, { id: null, name: 'Trop', type: 'percentage', value: 20_000, scope: 'all', targetIds: [], startsAt: new Date(), endsAt: null, isActive: true })).rejects.toThrow(/Pourcentage/);
    expect(await findProductIdsBySkus(['promo-001', 'INCONNU'])).toEqual({ ids: [productId], missing: ['INCONNU'] });
  });

  it('crée des codes promo uniques et utilisables', async () => {
    const base = { id: null, label: 'Bienvenue', type: 'fixed_amount' as const, value: 1500, minOrderAmount: 5_000n, maxDiscountAmount: null, usageLimitTotal: 100, usageLimitPerCustomer: null, startsAt: new Date(Date.now() - hour), endsAt: null, isActive: true };
    await saveCoupon(root, { ...base, code: 'bienvenue-1500' });
    await expect(saveCoupon(root, { ...base, code: 'BIENVENUE-1500' })).rejects.toThrow(/existe déjà/);
    await expect(saveCoupon(root, { ...base, code: 'a b' })).rejects.toThrow(/Code de 3/);
    const result = await evaluateCoupon('BIENVENUE-1500', { customerId: null, subtotal: 6_000n, eligibleSubtotal: 6_000n });
    expect(result.discount).toBe(1_500n);
    expect((await listCoupons(root)).find((c) => c.code === 'BIENVENUE-1500')!.status).toBe('running');
  });
});
