import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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
    /** Facture d'atelier réglée. Clé étrangère vers `invoices` posée par la migration 0017 (évite un import circulaire). */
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
    uniqueIndex('payments_one_active_per_invoice').on(t.invoiceId).where(sql`${t.status} in ('initiated', 'submitted', 'pending')`),
    index('payments_invoice_idx').on(t.invoiceId),
    check('payments_target_check', sql`num_nonnulls(${t.orderId}, ${t.invoiceId}) <= 1`),
    index('payments_status_check_idx').on(t.status, t.nextCheckAt),
    index('payments_order_idx').on(t.orderId),
  ],
);

export const paymentEventKind = pgEnum('payment_event_kind', [
  'initiate_request', 'initiate_response', 'callback', 'status_check', 'reconciliation', 'refund_request', 'refund_response', 'refund_check',
]);

/** Journal brut des échanges avec le prestataire (numéros masqués). Un même événement n'est jamais traité deux fois. */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: id(),
    paymentId: uuid().references(() => payments.id),
    refundId: uuid(),
    provider: paymentProvider().notNull(),
    kind: paymentEventKind().notNull(),
    providerStatus: text(),
    payload: jsonb(),
    dedupeKey: text().notNull().unique(),
    receivedAt: createdAt(),
    processedAt: at(),
    processingError: text(),
  },
  (t) => [index('payment_events_payment_idx').on(t.paymentId)],
);

export const refundStatus = pgEnum('refund_status', ['requested', 'submitted', 'completed', 'failed', 'rejected']);

export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    reference: text().notNull().unique(),
    paymentId: uuid().notNull().references(() => payments.id),
    /** refundId envoyé à PawaPay (UUID généré par nous avant l'appel). */
    providerRefundId: text().unique(),
    amount: amount().notNull(),
    currency: text().notNull().default('XAF'),
    status: refundStatus().notNull().default('requested'),
    reason: text().notNull(),
    requestedBy: uuid().references(() => users.id),
    failureCode: text(),
    failureMessage: text(),
    nextCheckAt: at(),
    completedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('refunds_amount_check', sql`${t.amount} > 0`), index('refunds_check_idx').on(t.status, t.nextCheckAt), index('refunds_payment_idx').on(t.paymentId)],
);

export const reconciliationIssue = pgEnum('reconciliation_issue', ['missing_provider', 'status_mismatch', 'amount_mismatch', 'stuck']);

export const paymentReconciliations = pgTable('payment_reconciliations', {
  id: id(),
  provider: paymentProvider().notNull(),
  periodStart: at().notNull(),
  periodEnd: at().notNull(),
  checked: integer().notNull().default(0),
  fixed: integer().notNull().default(0),
  issues: integer().notNull().default(0),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
});

export const reconciliationItems = pgTable(
  'reconciliation_items',
  {
    id: id(),
    reconciliationId: uuid().notNull().references(() => paymentReconciliations.id, { onDelete: 'cascade' }),
    paymentId: uuid().notNull().references(() => payments.id),
    issue: reconciliationIssue().notNull(),
    detail: text(),
    resolvedAt: at(),
    resolvedBy: uuid().references(() => users.id),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index('reconciliation_items_open_idx').on(t.resolvedAt)],
);
