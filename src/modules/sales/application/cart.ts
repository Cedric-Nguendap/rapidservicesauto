import 'server-only';
import { and, asc, eq, sql } from 'drizzle-orm';
import { evaluateCoupon, priceLines, type CouponResult, type PricedLine } from '@/modules/pricing';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { vatOn, withVat } from '@/platform/money/tax';
import { randomToken, sha256 } from '@/platform/security/tokens';
import { getVatRateBps } from '@/platform/settings';
import { cartItems, carts } from '../infra/schema';

export const MAX_LINE_QUANTITY = 99;

/** Désigne le panier courant : client connecté ou visiteur (jeton du cookie). */
export interface CartOwner {
  customerId: string | null;
  token: string | null;
}

export interface CartView {
  id: string | null;
  lines: PricedLine[];
  itemCount: number;
  subtotal: bigint;
  coupon: CouponResult | null;
  discount: bigint;
  /** Articles - remise, hors taxes (base des frais de livraison et des seuils). */
  total: bigint;
  /** Taux de TVA en vigueur (null : TVA désactivée), TVA sur `total` et montant TTC, livraison non comprise. */
  vatRateBps: number | null;
  tax: bigint;
  totalWithTax: bigint;
  hasIssues: boolean;
  /** Ce qui a changé depuis le dernier affichage (prix, stock), pour prévenir le client. */
  notices: string[];
}

async function findCart(owner: CartOwner, executor: Executor = getDb()) {
  const where = owner.customerId ? eq(carts.customerId, owner.customerId) : owner.token ? eq(carts.tokenHash, sha256(owner.token)) : null;
  if (!where) return null;
  const [cart] = await executor.select().from(carts).where(and(where, eq(carts.status, 'active'))).orderBy(asc(carts.createdAt)).limit(1);
  return cart ?? null;
}

/** Renvoie le panier, en le créant si besoin. `token` est renvoyé quand un cookie doit être posé. */
async function ensureCart(owner: CartOwner): Promise<{ id: string; token?: string }> {
  const existing = await findCart(owner);
  if (existing) return { id: existing.id };
  if (owner.customerId) {
    const [created] = await getDb().insert(carts).values({ customerId: owner.customerId }).returning({ id: carts.id });
    return { id: created!.id };
  }
  const token = randomToken();
  const [created] = await getDb().insert(carts).values({ tokenHash: sha256(token) }).returning({ id: carts.id });
  return { id: created!.id, token };
}

export async function addToCart(owner: CartOwner, variantId: string, quantity: number): Promise<{ token?: string; count: number }> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QUANTITY) throw new AppError('VALIDATION_FAILED', 'Quantité invalide.');
  const [line] = await priceLines([{ variantId, quantity }]);
  if (!line || line.issue === 'unavailable') throw new AppError('CONFLICT', 'Cet article n’est plus disponible.');
  const cart = await ensureCart(owner);
  await getDb().insert(cartItems).values({ cartId: cart.id, variantId, quantity })
    .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.variantId], set: { quantity: sql`least(${cartItems.quantity} + ${quantity}, ${MAX_LINE_QUANTITY})` } });
  await getDb().update(carts).set({ lastActivityAt: new Date(), reminderSentAt: null }).where(eq(carts.id, cart.id));
  return { token: cart.token, count: await countItems(owner, cart.token) };
}

export async function updateCartLine(owner: CartOwner, variantId: string, quantity: number): Promise<void> {
  const cart = await findCart(owner);
  if (!cart) return;
  if (quantity <= 0) await getDb().delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.variantId, variantId)));
  else await getDb().update(cartItems).set({ quantity: Math.min(quantity, MAX_LINE_QUANTITY) }).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.variantId, variantId)));
  await getDb().update(carts).set({ lastActivityAt: new Date() }).where(eq(carts.id, cart.id));
}

export async function setCartCoupon(owner: CartOwner, code: string | null): Promise<CouponResult | null> {
  const cart = await findCart(owner);
  if (!cart) throw new AppError('PRECONDITION_FAILED', 'Votre panier est vide.');
  if (!code) {
    await getDb().update(carts).set({ couponCode: null }).where(eq(carts.id, cart.id));
    return null;
  }
  const view = await getCart(owner, code);
  if (!view.coupon?.ok) throw new AppError('VALIDATION_FAILED', view.coupon?.message ?? 'Code invalide.', { fieldErrors: { code: view.coupon?.message ?? 'Code invalide' } });
  await getDb().update(carts).set({ couponCode: view.coupon.code! }).where(eq(carts.id, cart.id));
  return view.coupon;
}

export async function countItems(owner: CartOwner, token?: string): Promise<number> {
  const cart = await findCart(token ? { ...owner, token } : owner);
  if (!cart) return 0;
  const [row] = await getDb().select({ n: sql<number>`coalesce(sum(${cartItems.quantity}), 0)::int` }).from(cartItems).where(eq(cartItems.cartId, cart.id));
  return row?.n ?? 0;
}

export async function getCartItems(owner: CartOwner, executor: Executor = getDb()) {
  const cart = await findCart(owner, executor);
  if (!cart) return { cart: null, items: [] };
  const items = await executor.select({ variantId: cartItems.variantId, quantity: cartItems.quantity }).from(cartItems).where(eq(cartItems.cartId, cart.id)).orderBy(asc(cartItems.createdAt));
  return { cart, items };
}

/** Panier recalculé : prix actuels, disponibilité, code promo revalidé. */
export async function getCart(owner: CartOwner, couponOverride?: string): Promise<CartView> {
  const { cart, items } = await getCartItems(owner);
  const lines = await priceLines(items);
  const subtotal = lines.reduce((sum, l) => sum + l.lineTotal, 0n);
  const code = couponOverride ?? cart?.couponCode;
  const coupon = code && lines.length
    ? await evaluateCoupon(code, { customerId: owner.customerId, subtotal, eligibleSubtotal: lines.filter((l) => !l.promoted).reduce((s, l) => s + l.lineTotal, 0n) })
    : null;
  const discount = coupon?.ok ? coupon.discount : 0n;
  const vatRateBps = await getVatRateBps();
  const notices: string[] = [];
  if (coupon && !coupon.ok && !couponOverride) notices.push(`Code ${code} retiré : ${coupon.message}`);
  for (const l of lines) {
    if (l.issue === 'unavailable') notices.push(`« ${l.name} » n’est plus disponible : retirez-le pour continuer.`);
    if (l.issue === 'insufficient') notices.push(`« ${l.name} » : ${l.available > 0 ? `seulement ${l.available} en stock` : 'plus en stock'}. Ajustez la quantité.`);
  }
  return {
    id: cart?.id ?? null, lines, itemCount: lines.reduce((n, l) => n + l.quantity, 0), subtotal, coupon, discount,
    total: subtotal - discount, vatRateBps, tax: vatOn(subtotal - discount, vatRateBps), totalWithTax: withVat(subtotal - discount, vatRateBps), hasIssues: lines.some((l) => l.issue), notices,
  };
}

/** À la connexion : les articles du panier visiteur rejoignent le panier du compte. */
export async function mergeGuestCart(token: string, customerId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [guest] = await tx.select().from(carts).where(and(eq(carts.tokenHash, sha256(token)), eq(carts.status, 'active'))).for('update');
    if (!guest) return;
    const [own] = await tx.select().from(carts).where(and(eq(carts.customerId, customerId), eq(carts.status, 'active'))).limit(1);
    if (!own) {
      await tx.update(carts).set({ customerId, tokenHash: null, lastActivityAt: new Date() }).where(eq(carts.id, guest.id));
      return;
    }
    const lines = await tx.select().from(cartItems).where(eq(cartItems.cartId, guest.id));
    for (const line of lines) {
      await tx.insert(cartItems).values({ cartId: own.id, variantId: line.variantId, quantity: line.quantity })
        .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.variantId], set: { quantity: sql`least(greatest(${cartItems.quantity}, ${line.quantity}), ${MAX_LINE_QUANTITY})` } });
    }
    await tx.update(carts).set({ status: 'merged', tokenHash: null }).where(eq(carts.id, guest.id));
    await tx.update(carts).set({ lastActivityAt: new Date(), couponCode: own.couponCode ?? guest.couponCode }).where(eq(carts.id, own.id));
  });
}
