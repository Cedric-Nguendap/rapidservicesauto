import 'server-only';
import { and, desc, eq, sql, sum } from 'drizzle-orm';
import { createPersonalCoupon } from '@/modules/pricing';
import { coupons } from '@/modules/pricing/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { getSetting } from '@/platform/settings';
import { checkRedeem, pointsFor, pointsToReverse, pointsValue, type LoyaltyRules } from '../domain/loyalty';
import { loyaltyTransactions } from '../infra/schema';

/** Règles en vigueur ; `null` si le programme est désactivé ou incomplet (aucun point gagné ni converti). */
export async function loyaltyRules(executor: Executor = getDb()): Promise<(LoyaltyRules & { minRedeem: number; voucherDays: number | null }) | null> {
  const [enabled, spendPerPoint, pointValue, minRedeem, voucherDays] = await Promise.all([
    getSetting('loyalty.enabled', executor), getSetting('loyalty.spend_per_point', executor), getSetting('loyalty.point_value', executor),
    getSetting('loyalty.min_redeem_points', executor), getSetting('loyalty.voucher_days', executor),
  ]);
  if (!enabled || !spendPerPoint || !pointValue) return null;
  return { spendPerPoint, pointValue, minRedeem: minRedeem ?? 1, voucherDays };
}

async function balanceOf(executor: Executor, customerId: string): Promise<number> {
  const [row] = await executor.select({ total: sum(loyaltyTransactions.points) }).from(loyaltyTransactions).where(eq(loyaltyTransactions.customerId, customerId));
  return Number(row?.total ?? 0);
}

/** Verrou par client : deux opérations simultanées ne peuvent pas dépenser les mêmes points. */
const lockCustomer = (tx: Transaction, customerId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`loyalty:${customerId}`}, 0))`);

/**
 * Points d'une commande terminée (appelé dans la transaction de remise) : montant des articles après remise,
 * hors livraison. Idempotent par commande.
 */
export async function earnOrderPoints(tx: Transaction, order: { id: string; number: string; customerId: string; subtotal: bigint; discountTotal: bigint }): Promise<number> {
  const rules = await loyaltyRules(tx);
  if (!rules) return 0;
  const points = pointsFor(order.subtotal - order.discountTotal, rules);
  if (points <= 0) return 0;
  const inserted = await tx.insert(loyaltyTransactions).values({
    customerId: order.customerId, points, type: 'earn', orderId: order.id, label: `Commande ${order.number}`, idempotencyKey: `order:${order.id}:earn`,
  }).onConflictDoNothing({ target: loyaltyTransactions.idempotencyKey }).returning({ id: loyaltyTransactions.id });
  return inserted.length ? points : 0;
}

/** Remboursement d'une commande : retire les points correspondants (une seule fois par remboursement). */
export async function reverseOrderPoints(tx: Transaction, order: { id: string; number: string; customerId: string }, refunded: bigint, refundKey: string): Promise<number> {
  const rules = await loyaltyRules(tx);
  if (!rules) return 0;
  await lockCustomer(tx, order.customerId);
  const [fromOrder] = await tx.select({ total: sum(loyaltyTransactions.points) }).from(loyaltyTransactions)
    .where(and(eq(loyaltyTransactions.customerId, order.customerId), eq(loyaltyTransactions.orderId, order.id)));
  const points = pointsToReverse(refunded, rules, Number(fromOrder?.total ?? 0), await balanceOf(tx, order.customerId));
  if (points <= 0) return 0;
  const inserted = await tx.insert(loyaltyTransactions).values({
    customerId: order.customerId, points: -points, type: 'reverse', orderId: order.id, label: `Remboursement commande ${order.number}`, idempotencyKey: `refund:${refundKey}:reverse`,
  }).onConflictDoNothing({ target: loyaltyTransactions.idempotencyKey }).returning({ id: loyaltyTransactions.id });
  return inserted.length ? points : 0;
}

/** Conversion de points en bon de réduction personnel, à usage unique. */
export async function redeemPoints(customerId: string, points: number): Promise<{ code: string; amount: bigint; endsAt: Date | null }> {
  return getDb().transaction(async (tx) => {
    const rules = await loyaltyRules(tx);
    if (!rules) throw new AppError('PRECONDITION_FAILED', 'Le programme de fidélité n’est pas ouvert.');
    await lockCustomer(tx, customerId);
    const problem = checkRedeem(points, await balanceOf(tx, customerId), rules.minRedeem);
    if (problem) throw new AppError('VALIDATION_FAILED', problem, { fieldErrors: { points: problem } });
    const amount = pointsValue(points, rules);
    const endsAt = rules.voucherDays ? new Date(Date.now() + rules.voucherDays * 86_400_000) : null;
    const coupon = await createPersonalCoupon(tx, { customerId, amount, label: `Bon fidélité (${points} points)`, prefix: 'FID', endsAt });
    await tx.insert(loyaltyTransactions).values({ customerId, points: -points, type: 'redeem', couponId: coupon.id, label: `Bon ${coupon.code}`, idempotencyKey: `coupon:${coupon.id}` });
    return { code: coupon.code, amount, endsAt };
  });
}

/** Ajustement manuel par l'équipe (geste commercial, correction), motivé et audité. */
export async function adjustPoints(actor: Actor, customerId: string, points: number, reason: string): Promise<void> {
  requirePermission(actor, 'customers.manage');
  if (!Number.isInteger(points) || points === 0) throw new AppError('VALIDATION_FAILED', 'Indiquez un nombre de points entier, positif ou négatif.', { fieldErrors: { points: 'Nombre entier non nul' } });
  if (!reason.trim()) throw new AppError('VALIDATION_FAILED', 'Indiquez le motif de l’ajustement.', { fieldErrors: { reason: 'Motif obligatoire' } });
  await getDb().transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    const balance = await balanceOf(tx, customerId);
    if (balance + points < 0) throw new AppError('VALIDATION_FAILED', `Le solde ne peut pas devenir négatif (solde actuel : ${balance} points).`, { fieldErrors: { points: 'Solde insuffisant' } });
    const [row] = await tx.insert(loyaltyTransactions).values({ customerId, points, type: 'adjust', label: reason.trim(), createdBy: actor.userId }).returning({ id: loyaltyTransactions.id });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'loyalty.adjusted', entityType: 'customer', entityId: customerId, after: { points, transactionId: row!.id }, reason });
  });
}

/** Solde et historique d'un client (espace client, fiche client). */
export async function loyaltySummary(customerId: string, limit = 50) {
  const db = getDb();
  const [balance, history, rules] = await Promise.all([
    balanceOf(db, customerId),
    db.select({
      id: loyaltyTransactions.id, points: loyaltyTransactions.points, type: loyaltyTransactions.type, label: loyaltyTransactions.label, createdAt: loyaltyTransactions.createdAt,
      voucher: { code: coupons.code, value: coupons.value, used: sql<boolean>`${coupons.usedCount} > 0`, endsAt: coupons.endsAt },
    }).from(loyaltyTransactions).leftJoin(coupons, eq(coupons.id, loyaltyTransactions.couponId))
      .where(eq(loyaltyTransactions.customerId, customerId)).orderBy(desc(loyaltyTransactions.createdAt)).limit(limit),
    loyaltyRules(db),
  ]);
  const now = new Date();
  // Bons encore utilisables : non utilisés et non expirés.
  const vouchers = history.flatMap((h) => (h.voucher?.code && !h.voucher.used && (!h.voucher.endsAt || h.voucher.endsAt > now) ? [{ ...h.voucher, code: h.voucher.code }] : []));
  return { balance, value: rules ? pointsValue(balance, rules) : 0n, history, vouchers, rules };
}
