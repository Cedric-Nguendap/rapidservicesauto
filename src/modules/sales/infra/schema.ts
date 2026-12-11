import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { productVariants } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const cartStatus = pgEnum('cart_status', ['active', 'converted', 'merged']);

/** Panier d'un client connecté ou d'un visiteur (jeton du cookie, stocké haché). Aucun prix stocké. */
export const carts = pgTable(
  'carts',
  {
    id: id(),
    customerId: uuid().references(() => customers.id),
    tokenHash: text().unique(),
    couponCode: text(),
    status: cartStatus().notNull().default('active'),
    lastActivityAt: at().notNull().defaultNow(),
    reminderSentAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index('carts_customer_idx').on(t.customerId).where(sql`${t.status} = 'active'`), index('carts_activity_idx').on(t.lastActivityAt)],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: id(),
    cartId: uuid().notNull().references(() => carts.id, { onDelete: 'cascade' }),
    variantId: uuid().notNull().references(() => productVariants.id),
    quantity: integer().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.cartId, t.variantId), check('cart_items_quantity_check', sql`${t.quantity} between 1 and 999`)],
);
