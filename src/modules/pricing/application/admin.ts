import 'server-only';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { categories, productBrands, products, productVariants } from '@/modules/catalog/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { pgErrorCode } from '@/platform/db/helpers';
import { deleteOrDeactivate, removalMessage, type RemovalOutcome } from '@/platform/db/removal';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { couponRedemptions, coupons, promotions, promotionTargets } from '../infra/schema';

export type PromotionScope = 'all' | 'category' | 'brand' | 'product';
export type DiscountType = 'percentage' | 'fixed_amount' | 'free_shipping';
export const SCOPES: Record<PromotionScope, string> = { all: 'Tout le catalogue', category: 'Catégories', brand: 'Marques', product: 'Produits' };
export const DISCOUNT_TYPES: Record<DiscountType, string> = { percentage: 'Pourcentage', fixed_amount: 'Montant fixe', free_shipping: 'Livraison offerte' };

/** Période : programmée, en cours ou terminée. */
export function periodStatus(row: { isActive: boolean; startsAt: Date; endsAt: Date | null }, now = new Date()): 'inactive' | 'scheduled' | 'running' | 'ended' {
  if (!row.isActive) return 'inactive';
  if (row.startsAt > now) return 'scheduled';
  return row.endsAt && row.endsAt <= now ? 'ended' : 'running';
}

export interface PromotionInput {
  id: string | null; name: string; type: 'percentage' | 'fixed_amount'; value: number; scope: PromotionScope; targetIds: string[];
  startsAt: Date; endsAt: Date | null; isActive: boolean;
}

function checkPeriod(startsAt: Date, endsAt: Date | null) {
  if (endsAt && endsAt <= startsAt) throw new AppError('VALIDATION_FAILED', 'La fin précède le début.', { fieldErrors: { endsAt: 'Antérieure au début' } });
}
function checkValue(type: DiscountType, value: number) {
  if (type === 'percentage' && (value < 1 || value > 10_000)) throw new AppError('VALIDATION_FAILED', 'Pourcentage entre 0,01 et 100.', { fieldErrors: { value: 'Pourcentage invalide' } });
  if (type === 'fixed_amount' && value < 1) throw new AppError('VALIDATION_FAILED', 'Montant positif attendu.', { fieldErrors: { value: 'Montant invalide' } });
}

export async function listPromotions(actor: Actor) {
  requirePermission(actor, 'promotions.manage');
  const db = getDb();
  const [rows, targets] = await Promise.all([
    db.select().from(promotions).orderBy(desc(promotions.startsAt)),
    db.select({
      promotionId: promotionTargets.promotionId, targetId: promotionTargets.targetId,
      label: sql<string>`coalesce((select name from categories where id = "promotion_targets"."target_id"), (select name from product_brands where id = "promotion_targets"."target_id"),
        (select p.name || ' (' || (select string_agg(v.sku, ', ') from product_variants v where v.product_id = p.id) || ')' from products p where p.id = ${promotionTargets.targetId}), '?')`,
    }).from(promotionTargets),
  ]);
  return rows.map((p) => ({ ...p, status: periodStatus(p), targets: targets.filter((t) => t.promotionId === p.id).map((t) => ({ id: t.targetId, label: t.label })) }));
}

/** Retrouve les produits par SKU (sélection des produits d'une promotion). */
export async function findProductIdsBySkus(skus: string[]): Promise<{ ids: string[]; missing: string[] }> {
  const wanted = [...new Set(skus.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  if (!wanted.length) return { ids: [], missing: [] };
  const rows = await getDb().select({ sku: productVariants.sku, productId: productVariants.productId }).from(productVariants).where(inArray(productVariants.sku, wanted));
  return { ids: [...new Set(rows.map((r) => r.productId))], missing: wanted.filter((s) => !rows.some((r) => r.sku === s)) };
}

export async function savePromotion(actor: Actor, { id, targetIds, ...input }: PromotionInput): Promise<string> {
  requirePermission(actor, 'promotions.manage');
  checkValue(input.type, input.value);
  checkPeriod(input.startsAt, input.endsAt);
  const targets = input.scope === 'all' ? [] : [...new Set(targetIds)];
  if (input.scope !== 'all' && !targets.length) throw new AppError('VALIDATION_FAILED', 'Choisissez au moins une cible.', { fieldErrors: { targets: 'Aucune cible' } });
  if (targets.length) {
    const table = { category: categories, brand: productBrands, product: products }[input.scope as Exclude<PromotionScope, 'all'>];
    const found = await getDb().select({ id: table.id }).from(table).where(inArray(table.id, targets));
    if (found.length !== targets.length) throw new AppError('VALIDATION_FAILED', 'Une cible est introuvable.', { fieldErrors: { targets: 'Cible introuvable' } });
  }
  return getDb().transaction(async (tx) => {
    const [row] = id
      ? await tx.update(promotions).set(input).where(eq(promotions.id, id)).returning({ id: promotions.id })
      : await tx.insert(promotions).values(input).returning({ id: promotions.id });
    if (!row) throw new AppError('NOT_FOUND', 'Promotion introuvable.');
    await tx.delete(promotionTargets).where(eq(promotionTargets.promotionId, row.id));
    if (targets.length) await tx.insert(promotionTargets).values(targets.map((targetId) => ({ promotionId: row.id, targetId })));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'promotion.saved', entityType: 'promotion', entityId: row.id, after: { ...input, targets } });
    return row.id;
  });
}

export interface CouponInput {
  id: string | null; code: string; label: string; type: DiscountType; value: number; minOrderAmount: bigint | null; maxDiscountAmount: bigint | null;
  usageLimitTotal: number | null; usageLimitPerCustomer: number | null; startsAt: Date; endsAt: Date | null; isActive: boolean;
}

export async function listCoupons(actor: Actor) {
  requirePermission(actor, 'promotions.manage');
  const rows = await getDb().select({
    coupon: coupons,
    redeemed: sql<string>`(select coalesce(sum(r.amount), 0)::text from coupon_redemptions r where r.coupon_id = "coupons"."id" and r.released_at is null)`,
  }).from(coupons).where(isNull(coupons.customerId)).orderBy(asc(coupons.code)); // Bons personnels (fidélité) : sur la fiche client.
  return rows.map((r) => ({ ...r.coupon, status: periodStatus(r.coupon), redeemed: BigInt(r.redeemed) }));
}

export async function saveCoupon(actor: Actor, { id, ...input }: CouponInput): Promise<string> {
  requirePermission(actor, 'promotions.manage');
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,30}$/.test(code)) throw new AppError('VALIDATION_FAILED', 'Code de 3 à 30 lettres, chiffres ou tirets.', { fieldErrors: { code: 'Code invalide' } });
  checkPeriod(input.startsAt, input.endsAt);
  const value = input.type === 'free_shipping' ? 0 : input.value;
  checkValue(input.type, value);
  const values = { ...input, code, value };
  try {
    return await getDb().transaction(async (tx) => {
      if (id) {
        const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(couponRedemptions).where(eq(couponRedemptions.couponId, id));
        const [before] = await tx.select().from(coupons).where(and(eq(coupons.id, id), isNull(coupons.customerId))).for('update');
        if (!before) throw new AppError('NOT_FOUND', 'Code introuvable.');
        if ((used?.n ?? 0) > 0 && (before.code !== code || before.type !== input.type || before.value !== value)) {
          throw new AppError('CONFLICT', 'Ce code a déjà servi : son code et sa remise ne peuvent plus changer. Créez-en un nouveau.');
        }
      }
      const [row] = id
        ? await tx.update(coupons).set(values).where(eq(coupons.id, id)).returning({ id: coupons.id })
        : await tx.insert(coupons).values(values).returning({ id: coupons.id });
      await recordAudit(tx, { actor: toAuditActor(actor), action: 'coupon.saved', entityType: 'coupon', entityId: row!.id, after: { code, type: input.type, value, isActive: input.isActive } });
      return row!.id;
    });
  } catch (error) {
    if (pgErrorCode(error) === '23505') throw new AppError('CONFLICT', 'Ce code existe déjà.', { fieldErrors: { code: 'Déjà utilisé' } });
    throw error;
  }
}

/** Supprime une promotion et ses cibles : les prix déjà facturés sont figés sur les commandes, rien d'autre n'y renvoie. */
export async function deletePromotion(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'promotions.manage');
  return getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(promotions).where(eq(promotions.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', 'Promotion introuvable.');
    const outcome = await deleteOrDeactivate(tx, promotions, id);
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'promotion.deleted' : 'promotion.deactivated', entityType: 'promotion', entityId: id, before: { name: row.name } });
    return { outcome, message: removalMessage(outcome, `Promotion « ${row.name} »`, 'elle est liée à des commandes ; elle ne s’applique plus', true) };
  });
}

/** Supprime un code promo jamais utilisé ; sinon le désactive (les commandes qui l'ont utilisé gardent leur remise). */
export async function deleteCoupon(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'promotions.manage');
  return getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(coupons).where(eq(coupons.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', 'Code promo introuvable.');
    const outcome = await deleteOrDeactivate(tx, coupons, id);
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'coupon.deleted' : 'coupon.deactivated', entityType: 'coupon', entityId: id, before: { code: row.code } });
    return { outcome, message: removalMessage(outcome, `Code « ${row.code} »`, 'il a déjà servi sur des commandes ; il n’est plus accepté') };
  });
}
