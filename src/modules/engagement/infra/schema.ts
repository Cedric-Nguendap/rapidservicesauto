import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { products } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { createdAt } from '@/platform/db/columns';

export const favorites = pgTable(
  'favorites',
  {
    customerId: uuid().notNull().references(() => customers.id),
    productId: uuid().notNull().references(() => products.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.productId] }), index('favorites_product_idx').on(t.productId)],
);
