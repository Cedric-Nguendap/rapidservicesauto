import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, primaryKey, smallint, text, unique, uuid } from 'drizzle-orm/pg-core';
import { products } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { coupons } from '@/modules/pricing/infra/schema';
import { orderItems, orders } from '@/modules/sales/infra/schema';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';
import { LOYALTY_TYPES } from '../domain/loyalty';
import { REVIEW_STATUSES } from '../domain/reviews';

export const favorites = pgTable(
  'favorites',
  {
    customerId: uuid().notNull().references(() => customers.id),
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.productId] }), index('favorites_product_idx').on(t.productId)],
);

export const loyaltyType = pgEnum('loyalty_type', LOYALTY_TYPES);

/**
 * Mouvements de points de fidélité (registre en ajout seul) : le solde est la somme des points.
 * La clé d'idempotence empêche de créditer deux fois la même commande ou de retirer deux fois le même remboursement.
 */
export const loyaltyTransactions = pgTable(
  'loyalty_transactions',
  {
    id: id(),
    customerId: uuid().notNull().references(() => customers.id),
    /** Positif : gain ou ajustement ; négatif : conversion, retrait ou ajustement. */
    points: integer().notNull(),
    type: loyaltyType().notNull(),
    orderId: uuid().references(() => orders.id),
    couponId: uuid().references(() => coupons.id),
    label: text().notNull(),
    idempotencyKey: text().unique(),
    createdBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('loyalty_transactions_customer_idx').on(t.customerId, t.createdAt),
    check('loyalty_transactions_points_check', sql`${t.points} <> 0`),
  ],
);

export const reviewStatus = pgEnum('review_status', REVIEW_STATUSES);

/**
 * Avis produit, réservé aux clients ayant reçu l'article (ligne de commande terminée) et publié après modération.
 * Un avis par client et par produit : une nouvelle saisie remplace l'ancienne et repasse en modération.
 */
export const reviews = pgTable(
  'reviews',
  {
    id: id(),
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    customerId: uuid().notNull().references(() => customers.id),
    /** Achat qui justifie l'avis (« achat vérifié »). */
    orderItemId: uuid().notNull().references(() => orderItems.id),
    rating: smallint().notNull(),
    title: text(),
    body: text().notNull(),
    status: reviewStatus().notNull().default('pending'),
    moderatedBy: uuid().references(() => users.id),
    moderatedAt: at(),
    rejectionReason: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('reviews_customer_product_unique').on(t.customerId, t.productId),
    index('reviews_product_status_idx').on(t.productId, t.status),
    index('reviews_status_idx').on(t.status, t.createdAt),
    check('reviews_rating_check', sql`${t.rating} between 1 and 5`),
  ],
);

export const newsletterStatus = pgEnum('newsletter_status', ['sending', 'sent']);

/**
 * Campagnes de newsletter (e-mail). L'envoi se fait en tâche de fond par pages triées par client :
 * `cursor` garde le dernier client traité pour reprendre après interruption sans doublon.
 */
export const newsletterCampaigns = pgTable(
  'newsletter_campaigns',
  {
    id: id(),
    subject: text().notNull(),
    message: text().notNull(),
    status: newsletterStatus().notNull().default('sending'),
    /** Taille de l'audience au lancement (indicatif). */
    audience: integer().notNull(),
    sent: integer().notNull().default(0),
    cursor: uuid(),
    createdBy: uuid().notNull().references(() => users.id),
    createdAt: createdAt(),
    completedAt: at(),
  },
  (t) => [index('newsletter_campaigns_created_idx').on(t.createdAt)],
);
