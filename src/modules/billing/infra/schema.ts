import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, index, integer, jsonb, numeric, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { payments } from '@/modules/payments/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';
import { LINE_TYPES, REVENUE_CATEGORIES, type BillToSnapshot, type ReceiptSnapshot, type SellerSnapshot } from '../domain/documents';

/*
 * Documents comptables : émis une seule fois, jamais modifiés ni supprimés
 * (déclencheur `billing_immutable` dans la migration). Une erreur se corrige par un avoir.
 */

/** Reçu de paiement : un par paiement réussi, émis automatiquement. */
export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    number: text().notNull().unique(),
    paymentId: uuid().notNull().unique().references(() => payments.id),
    orderId: uuid(),
    customerId: uuid().references(() => customers.id),
    amount: amount().notNull(),
    currency: text().notNull().default('XAF'),
    snapshot: jsonb().$type<ReceiptSnapshot>().notNull(),
    issuedAt: at().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index('receipts_order_idx').on(t.orderId), check('receipts_amount_check', sql`${t.amount} > 0`)],
);

export const invoiceType = pgEnum('invoice_type', ['parts_sale', 'service']);
export const invoiceLineType = pgEnum('invoice_line_type', LINE_TYPES);
export const revenueCategory = pgEnum('revenue_category', REVENUE_CATEGORIES);

/** Facture : numérotée à l'émission (série continue par année), coordonnées et mentions figées. */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    number: text().notNull().unique(),
    type: invoiceType().notNull(),
    customerId: uuid().notNull().references(() => customers.id),
    orderId: uuid().unique(),
    interventionId: uuid().unique(),
    seller: jsonb().$type<SellerSnapshot>().notNull(),
    billTo: jsonb().$type<BillToSnapshot>().notNull(),
    reference: text(),
    /** Numéro du bon de commande remis par le client (professionnels), repris sur la facture. */
    purchaseOrderNumber: text(),
    currency: text().notNull().default('XAF'),
    subtotal: amount().notNull(),
    discountTotal: amount().notNull().default(sql`0`),
    shippingTotal: amount().notNull().default(sql`0`),
    grandTotal: amount().notNull(),
    taxRateBps: integer(),
    /** TVA contenue dans `grandTotal`. */
    taxTotal: amount().notNull().default(sql`0`),
    /** Vrai pour les factures antérieures saisies TTC ; sinon lignes HT et TVA ajoutée. */
    pricesIncludeTax: boolean().notNull().default(false),
    legalMentions: text(),
    issuedAt: at().notNull().defaultNow(),
    issuedBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('invoices_customer_idx').on(t.customerId, t.issuedAt),
    index('invoices_issued_idx').on(t.issuedAt),
    check('invoices_total_check', sql`${t.grandTotal} = ${t.subtotal} - ${t.discountTotal} + ${t.shippingTotal} + case when ${t.pricesIncludeTax} then 0 else ${t.taxTotal} end and ${t.grandTotal} >= 0`),
  ],
);

export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: id(),
    invoiceId: uuid().notNull().references(() => invoices.id),
    position: integer().notNull(),
    lineType: invoiceLineType().notNull(),
    description: text().notNull(),
    sku: text(),
    quantity: numeric({ precision: 10, scale: 2 }).notNull(),
    unitPrice: bigint({ mode: 'bigint' }).notNull(),
    lineTotal: bigint({ mode: 'bigint' }).notNull(),
    revenueCategory: revenueCategory().notNull(),
  },
  (t) => [index('invoice_lines_invoice_idx').on(t.invoiceId, t.position)],
);

/** Avoir : annule tout ou partie d'une facture émise. */
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: id(),
    number: text().notNull().unique(),
    invoiceId: uuid().notNull().references(() => invoices.id),
    reason: text().notNull(),
    currency: text().notNull().default('XAF'),
    amount: amount().notNull(),
    taxTotal: amount().notNull().default(sql`0`),
    issuedAt: at().notNull().defaultNow(),
    issuedBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('credit_notes_invoice_idx').on(t.invoiceId), check('credit_notes_amount_check', sql`${t.amount} > 0`)],
);

/**
 * Suivi du règlement d'une facture (la facture elle-même ne change jamais) : échéance convenue avec le client,
 * motif d'un véhicule restitué avec un reste à payer, relances envoyées.
 */
export const invoiceFollowups = pgTable('invoice_followups', {
  invoiceId: uuid().primaryKey().references(() => invoices.id),
  /** Date limite de paiement convenue. Null : relance après le délai réglé dans les paramètres. */
  dueDate: date(),
  /** Accord ou motif (ex. « paiera le solde vendredi »). */
  note: text(),
  remindersSent: integer().notNull().default(0),
  lastReminderAt: at(),
  updatedBy: uuid().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('invoice_followups_due_idx').on(t.dueDate)]);
