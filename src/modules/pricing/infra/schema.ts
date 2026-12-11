import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgEnum, pgTable, pgView, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/modules/customers/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const discountType = pgEnum('discount_type', ['percentage', 'fixed_amount', 'free_shipping']);
export const promotionScope = pgEnum('promotion_scope', ['all', 'category', 'brand', 'product']);

/** Promotion automatique, appliquée au prix affiché. `value` : points de base ou FCFA. */
export const promotions = pgTable(
  'promotions',
  {
    id: id(),
    name: text().notNull(),
    type: discountType().notNull(),
    value: integer().notNull(),
    scope: promotionScope().notNull(),
    startsAt: at().notNull(),
    endsAt: at(),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('promotions_value_check', sql`${t.value} > 0 and (${t.type} <> 'percentage' or ${t.value} <= 10000)`),
    check('promotions_type_check', sql`${t.type} <> 'free_shipping'`),
  ],
);

export const promotionTargets = pgTable(
  'promotion_targets',
  {
    promotionId: uuid().notNull().references(() => promotions.id, { onDelete: 'cascade' }),
    targetId: uuid().notNull(),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.targetId] })],
);

export const coupons = pgTable(
  'coupons',
  {
    id: id(),
    /** Toujours en majuscules. */
    code: text().notNull().unique(),
    label: text().notNull(),
    type: discountType().notNull(),
    value: integer().notNull().default(0),
    minOrderAmount: amount(),
    maxDiscountAmount: amount(),
    usageLimitTotal: integer(),
    usageLimitPerCustomer: integer(),
    usedCount: integer().notNull().default(0),
    /** Coupon personnel (points de fidélité convertis). */
    customerId: uuid().references(() => customers.id),
    startsAt: at().notNull(),
    endsAt: at(),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('coupons_used_check', sql`${t.usedCount} >= 0 and (${t.usageLimitTotal} is null or ${t.usedCount} <= ${t.usageLimitTotal})`)],
);

export const couponRedemptions = pgTable(
  'coupon_redemptions',
  {
    id: id(),
    couponId: uuid().notNull().references(() => coupons.id),
    orderId: uuid().notNull().unique(),
    customerId: uuid().notNull(),
    amount: amount().notNull(),
    /** Commande annulée : l'utilisation est rendue. */
    releasedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index('coupon_redemptions_customer_idx').on(t.couponId, t.customerId)],
);

/**
 * Prix et disponibilité de chaque variante, calculés par la base (migration 0005).
 * SOURCE UNIQUE du prix : vitrine, panier, commande et devis lisent cette vue.
 */
export const variantOffers = pgView('variant_offers', {
  variantId: uuid('variant_id').notNull(),
  productId: uuid('product_id').notNull(),
  listPrice: bigint('list_price', { mode: 'bigint' }).notNull(),
  finalPrice: bigint('final_price', { mode: 'bigint' }).notNull(),
  promotionId: uuid('promotion_id'),
  available: integer('available').notNull(),
}).existing();
