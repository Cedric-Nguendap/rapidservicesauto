import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { orders } from '@/modules/sales/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const paymentMethod = pgEnum('payment_method', ['mobile_money_online', 'cash_counter', 'cash_on_delivery', 'card_terminal', 'bank_transfer', 'other']);
export const paymentProvider = pgEnum('payment_provider', ['pawapay', 'manual']);
export const paymentStatus = pgEnum('payment_status', ['initiated', 'submitted', 'pending', 'completed', 'failed', 'expired', 'cancelled']);

/**
 * Paiement d'une commande (et plus tard d'une facture d'atelier).
 * Les paiements manuels (caisse, livraison) sont saisis par la personne qui encaisse.
 */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    reference: text().notNull().unique(),
    method: paymentMethod().notNull(),
    provider: paymentProvider().notNull(),
    collectedBy: uuid().references(() => users.id),
    providerTransactionId: text().unique(),
    orderId: uuid().references(() => orders.id),
    invoiceId: uuid(),
    customerId: uuid().notNull().references(() => customers.id),
    amount: amount().notNull(),
    currency: text().notNull().default('XAF'),
    payerMsisdn: text(),
    providerChannel: text(),
    status: paymentStatus().notNull(),
    failureCode: text(),
    failureMessage: text(),
    initiatedBy: uuid().references(() => users.id),
    completedAt: at(),
    lastCheckedAt: at(),
    nextCheckAt: at(),
    idempotencyKey: text().notNull().unique(),
    metadata: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('payments_amount_check', sql`${t.amount} > 0`),
    uniqueIndex('payments_one_active_per_order').on(t.orderId).where(sql`${t.status} in ('initiated', 'submitted', 'pending')`),
    index('payments_status_check_idx').on(t.status, t.nextCheckAt),
    index('payments_order_idx').on(t.orderId),
  ],
);
