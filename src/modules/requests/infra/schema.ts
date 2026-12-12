import { index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { products } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { mediaAssets } from '@/modules/media/infra/schema';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const requestType = pgEnum('request_type', ['contact', 'part_search', 'product_question', 'workshop_quote']);
export const requestStatus = pgEnum('request_status', ['new', 'in_progress', 'answered', 'closed']);
export const requestEventKind = pgEnum('request_event_kind', ['note', 'reply', 'status']);

/** Demandes clients : contact, pièce introuvable, question sur un produit. */
export const customerRequests = pgTable(
  'customer_requests',
  {
    id: id(),
    number: text().notNull().unique(),
    type: requestType().notNull(),
    status: requestStatus().notNull().default('new'),
    name: text().notNull(),
    phone: text(),
    email: text(),
    customerId: uuid().references(() => customers.id),
    subject: text(),
    message: text().notNull(),
    vehicle: text(),
    reference: text(),
    productId: uuid().references(() => products.id),
    assignedTo: uuid().references(() => users.id),
    answeredAt: at(),
    closedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('customer_requests_status_idx').on(t.status, t.createdAt), index('customer_requests_customer_idx').on(t.customerId)],
);

export const customerRequestPhotos = pgTable('customer_request_photos', {
  id: id(),
  requestId: uuid().notNull().references(() => customerRequests.id, { onDelete: 'cascade' }),
  mediaId: uuid().notNull().references(() => mediaAssets.id),
});

/** Historique : notes internes, réponses envoyées au client, changements de statut. */
export const customerRequestEvents = pgTable('customer_request_events', {
  id: id(),
  requestId: uuid().notNull().references(() => customerRequests.id, { onDelete: 'cascade' }),
  kind: requestEventKind().notNull(),
  authorId: uuid().references(() => users.id),
  body: text().notNull(),
  createdAt: createdAt(),
}, (t) => [index('customer_request_events_request_idx').on(t.requestId, t.createdAt)]);
