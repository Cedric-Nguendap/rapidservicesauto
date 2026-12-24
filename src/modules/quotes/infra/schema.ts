import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, numeric, pgEnum, pgTable, text, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { productVariants } from '@/modules/catalog/infra/schema';
import type { SellerSnapshot } from '@/modules/billing/domain/documents';
import { customers, customerVehicles } from '@/modules/customers/infra/schema';
import { appointments, garageServices } from '@/modules/garage/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { customerRequests } from '@/modules/requests/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const quoteStatus = pgEnum('quote_status', ['draft', 'sent', 'accepted', 'rejected', 'expired', 'cancelled', 'converted']);
export const quoteKind = pgEnum('quote_kind', ['workshop', 'parts_only']);
export const quoteLineType = pgEnum('quote_line_type', ['labor', 'part', 'fee', 'discount']);
export const quoteDecision = pgEnum('quote_decision', ['accepted', 'rejected']);
export const quoteDecisionChannel = pgEnum('quote_decision_channel', ['online', 'counter', 'phone']);

/** Devis : l'en-tête évolue, chaque version envoyée est figée dans `quote_revisions`. */
export const quotes = pgTable('quotes', {
  id: id(),
  number: text().notNull().unique(),
  customerId: uuid().notNull().references(() => customers.id),
  customerVehicleId: uuid().references(() => customerVehicles.id),
  vehicleText: text(),
  contactName: text().notNull(),
  contactPhone: text(),
  contactEmail: text(),
  requestId: uuid().references(() => customerRequests.id),
  appointmentId: uuid().references(() => appointments.id),
  kind: quoteKind().notNull(),
  status: quoteStatus().notNull().default('draft'),
  currentRevisionId: uuid().references((): AnyPgColumn => quoteRevisions.id),
  acceptedRevisionId: uuid().references((): AnyPgColumn => quoteRevisions.id),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('quotes_status_idx').on(t.status), index('quotes_customer_idx').on(t.customerId)]);

/** Version d'un devis. Une fois envoyée (`frozen_at`), elle et ses lignes ne changent plus (triggers, migration 0014). */
export const quoteRevisions = pgTable('quote_revisions', {
  id: id(),
  quoteId: uuid().notNull().references((): AnyPgColumn => quotes.id, { onDelete: 'cascade' }),
  revisionNumber: integer().notNull(),
  validUntil: date().notNull(),
  subtotalLabor: amount().notNull().default(sql`0`),
  subtotalParts: amount().notNull().default(sql`0`),
  subtotalFees: amount().notNull().default(sql`0`),
  discountTotal: amount().notNull().default(sql`0`),
  grandTotal: amount().notNull().default(sql`0`),
  taxRateBps: integer(),
  /** TVA contenue dans `grandTotal`. */
  taxTotal: amount().notNull().default(sql`0`),
  /** Vrai pour les versions antérieures saisies TTC ; sinon lignes HT et TVA ajoutée. */
  pricesIncludeTax: boolean().notNull().default(false),
  notesToCustomer: text(),
  /** Coordonnées du garage figées à l'envoi. */
  seller: jsonb().$type<SellerSnapshot>(),
  sentAt: at(),
  frozenAt: at(),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  unique('quote_revisions_number_uq').on(t.quoteId, t.revisionNumber),
  check('quote_revisions_total_chk', sql`${t.grandTotal} = ${t.subtotalLabor} + ${t.subtotalParts} + ${t.subtotalFees} - ${t.discountTotal} + case when ${t.pricesIncludeTax} then 0 else ${t.taxTotal} end`),
]);

export const quoteLines = pgTable('quote_lines', {
  id: id(),
  revisionId: uuid().notNull().references(() => quoteRevisions.id, { onDelete: 'cascade' }),
  lineType: quoteLineType().notNull(),
  serviceId: uuid().references(() => garageServices.id),
  variantId: uuid().references(() => productVariants.id),
  description: text().notNull(),
  quantity: numeric({ precision: 10, scale: 2 }).notNull(),
  unitPrice: amount().notNull(),
  lineTotal: amount().notNull(),
  position: integer().notNull(),
}, (t) => [
  index('quote_lines_revision_idx').on(t.revisionId, t.position),
  check('quote_lines_quantity_chk', sql`${t.quantity} > 0`),
  check('quote_lines_price_chk', sql`${t.unitPrice} >= 0`),
]);

/** Décisions du client : en ligne (lien signé) ou enregistrées par l'équipe (comptoir, téléphone). */
export const quoteDecisions = pgTable('quote_decisions', {
  id: id(),
  quoteId: uuid().notNull().references(() => quotes.id, { onDelete: 'cascade' }),
  revisionId: uuid().notNull().references(() => quoteRevisions.id),
  decision: quoteDecision().notNull(),
  channel: quoteDecisionChannel().notNull(),
  recordedBy: uuid().references(() => users.id),
  comment: text(),
  ip: text(),
  decidedAt: createdAt(),
}, (t) => [index('quote_decisions_quote_idx').on(t.quoteId)]);
