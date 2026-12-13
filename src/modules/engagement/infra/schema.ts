import { sql } from 'drizzle-orm';
import { check, index, pgEnum, pgTable, primaryKey, smallint, text, unique, uuid } from 'drizzle-orm/pg-core';
import { products } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { orderItems } from '@/modules/sales/infra/schema';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';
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
