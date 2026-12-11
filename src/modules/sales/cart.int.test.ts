import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { customers } from '@/modules/customers/infra/schema';
import { adjustStock } from '@/modules/inventory';
import { coupons } from '@/modules/pricing/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor } from '@/platform/rbac';
import { addToCart, getCart, mergeGuestCart, setCartCoupon, updateCartLine } from './index';

const root = systemActor('test');
let promoted: string;
let normal: string;

const make = async (sku: string, price: bigint, salePrice: bigint | null, categoryId: string) => {
  const id = await saveProduct(root, {
    id: null, name: sku, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku, barcode: null, label: null, price, salePrice, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  const variantId = (await getProductForEdit(root, id))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 5, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  return variantId;
};

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Panier', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Panier')!.id;
  promoted = await make('CART-PROMO', 10_000n, 8_000n, categoryId);
  normal = await make('CART-NORMAL', 20_000n, null, categoryId);
  await getDb().insert(coupons).values({ code: 'BIENVENUE10', label: '-10 %', type: 'percentage', value: 1000, startsAt: new Date(Date.now() - 60_000), usageLimitPerCustomer: 1 });
});

describe('panier', () => {
  it('recalcule les prix côté serveur, signale le stock insuffisant et cumule les quantités', async () => {
    const { token } = await addToCart({ customerId: null, token: null }, promoted, 2);
    const owner = { customerId: null, token: token! };
    await addToCart(owner, promoted, 2);
    await addToCart(owner, normal, 1);
    let cart = await getCart(owner);
    expect(cart.lines.map((l) => [l.sku, l.quantity, l.unitPrice])).toEqual([['CART-PROMO', 4, 8_000n], ['CART-NORMAL', 1, 20_000n]]);
    expect(cart.subtotal).toBe(52_000n);
    await updateCartLine(owner, promoted, 9);
    cart = await getCart(owner);
    expect(cart.hasIssues).toBe(true);
    expect(cart.notices[0]).toMatch(/seulement 5 en stock/);
  });

  it('applique un code promo sans cumul avec les articles déjà en promotion', async () => {
    const [customer] = await getDb().insert(customers).values({ name: 'Client panier' }).returning();
    const owner = { customerId: customer!.id, token: null };
    await addToCart(owner, promoted, 1);
    await expect(setCartCoupon(owner, 'BIENVENUE10')).rejects.toThrow(/déjà en promotion/);
    await addToCart(owner, normal, 1);
    expect((await setCartCoupon(owner, 'bienvenue10'))!.discount).toBe(2_000n);
    expect((await getCart(owner)).total).toBe(26_000n);
    await expect(setCartCoupon({ customerId: null, token: 'x' }, 'BIENVENUE10')).rejects.toThrow();
  });

  it('fusionne le panier visiteur dans le panier du compte à la connexion', async () => {
    const [customer] = await getDb().insert(customers).values({ name: 'Client fusion' }).returning();
    await addToCart({ customerId: customer!.id, token: null }, normal, 1);
    const { token } = await addToCart({ customerId: null, token: null }, normal, 3);
    await addToCart({ customerId: null, token: token! }, promoted, 1);
    await mergeGuestCart(token!, customer!.id);
    const cart = await getCart({ customerId: customer!.id, token: null });
    expect(cart.lines.map((l) => [l.sku, l.quantity])).toEqual([['CART-NORMAL', 3], ['CART-PROMO', 1]]);
    expect((await getCart({ customerId: null, token: token! })).lines).toHaveLength(0);
    const [stored] = await getDb().select().from(customers).where(eq(customers.id, customer!.id));
    expect(stored).toBeDefined();
  });
});
