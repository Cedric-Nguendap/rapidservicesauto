import 'server-only';
import { randomInt } from 'node:crypto';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { Executor } from '@/platform/db/client';
import { getDb } from '@/platform/db/client';
import { format, money } from '@/platform/money';
import { couponRedemptions, coupons } from '../infra/schema';

export interface CouponResult {
  ok: boolean;
  message?: string;
  couponId?: string;
  code?: string;
  label?: string;
  discount: bigint;
  freeShipping: boolean;
}

/**
 * Évalue un code promo sur un panier. Sans cumul : la remise ne porte que sur les articles
 * qui ne bénéficient d'aucune promotion (règle A11, par défaut).
 */
export async function evaluateCoupon(
  code: string,
  context: { customerId: string | null; eligibleSubtotal: bigint; subtotal: bigint },
  executor: Executor = getDb(),
): Promise<CouponResult> {
  const fail = (message: string): CouponResult => ({ ok: false, message, discount: 0n, freeShipping: false });
  const [coupon] = await executor.select().from(coupons).where(eq(coupons.code, code.trim().toUpperCase()));
  const now = new Date();
  if (!coupon || !coupon.isActive || coupon.startsAt > now || (coupon.endsAt && coupon.endsAt <= now)) return fail('Ce code promo n’est pas valable.');
  if (coupon.customerId && coupon.customerId !== context.customerId) return fail('Ce code promo est personnel.');
  if (coupon.usageLimitTotal !== null && coupon.usedCount >= coupon.usageLimitTotal) return fail('Ce code promo a atteint sa limite d’utilisation.');
  if (coupon.usageLimitPerCustomer !== null) {
    if (!context.customerId) return fail('Connectez-vous pour utiliser ce code promo.');
    const [used] = await executor.select({ n: count() }).from(couponRedemptions)
      .where(and(eq(couponRedemptions.couponId, coupon.id), eq(couponRedemptions.customerId, context.customerId), isNull(couponRedemptions.releasedAt)));
    if ((used?.n ?? 0) >= coupon.usageLimitPerCustomer) return fail('Vous avez déjà utilisé ce code promo.');
  }
  if (coupon.minOrderAmount !== null && context.subtotal < coupon.minOrderAmount) {
    return fail(`Ce code s’applique dès ${format(money(coupon.minOrderAmount))} d’achat.`);
  }
  const base = { ok: true, couponId: coupon.id, code: coupon.code, label: coupon.label };
  if (coupon.type === 'free_shipping') return { ...base, discount: 0n, freeShipping: true };
  if (context.eligibleSubtotal <= 0n) return fail('Les articles de votre panier sont déjà en promotion : ce code ne se cumule pas.');
  let discount = coupon.type === 'percentage'
    ? (context.eligibleSubtotal * BigInt(coupon.value) * 2n + 10_000n) / 20_000n
    : BigInt(coupon.value);
  if (coupon.maxDiscountAmount !== null && discount > coupon.maxDiscountAmount) discount = coupon.maxDiscountAmount;
  if (discount > context.eligibleSubtotal) discount = context.eligibleSubtotal;
  return { ...base, discount, freeShipping: false };
}

/** Enregistre l'utilisation d'un code à la commande ; échoue si la limite vient d'être atteinte. */
export async function redeemCoupon(executor: Executor, input: { couponId: string; orderId: string; customerId: string; amount: bigint }): Promise<boolean> {
  const [updated] = await executor.update(coupons).set({ usedCount: sql`${coupons.usedCount} + 1` })
    .where(and(eq(coupons.id, input.couponId), sql`(${coupons.usageLimitTotal} is null or ${coupons.usedCount} < ${coupons.usageLimitTotal})`))
    .returning({ id: coupons.id });
  if (!updated) return false;
  await executor.insert(couponRedemptions).values(input);
  return true;
}

/** Sans 0/O ni 1/I : un code lisible au téléphone. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Bon personnel à usage unique, d'un montant fixe (ex. points de fidélité convertis).
 * Le code est tiré au hasard ; une collision (très improbable) est retentée.
 */
export async function createPersonalCoupon(
  executor: Executor,
  input: { customerId: string; amount: bigint; label: string; prefix: string; endsAt: Date | null },
): Promise<{ id: string; code: string }> {
  if (input.amount <= 0n || input.amount > 2_147_483_647n) throw new Error('Montant de bon invalide');
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = `${input.prefix}-${Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')}`;
    const [row] = await executor.insert(coupons).values({
      code, label: input.label, type: 'fixed_amount', value: Number(input.amount), usageLimitTotal: 1, usageLimitPerCustomer: 1,
      customerId: input.customerId, startsAt: new Date(), endsAt: input.endsAt,
    }).onConflictDoNothing({ target: coupons.code }).returning({ id: coupons.id, code: coupons.code });
    if (row) return row;
  }
  throw new Error('Impossible de générer un code de bon unique');
}

export async function releaseCoupon(executor: Executor, orderId: string): Promise<void> {
  const [row] = await executor.update(couponRedemptions).set({ releasedAt: new Date() })
    .where(and(eq(couponRedemptions.orderId, orderId), isNull(couponRedemptions.releasedAt))).returning();
  if (row) await executor.update(coupons).set({ usedCount: sql`greatest(${coupons.usedCount} - 1, 0)` }).where(eq(coupons.id, row.couponId));
}
