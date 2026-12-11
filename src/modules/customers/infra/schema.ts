import { bigint, boolean, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { users } from '@/modules/identity/infra/schema';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const customerType = pgEnum('customer_type', ['individual', 'business']);
export const customerSource = pgEnum('customer_source', ['web', 'counter', 'phone', 'import']);

/** Client, avec ou sans compte en ligne (décision A7). */
export const customers = pgTable(
  'customers',
  {
    id: id(),
    userId: uuid().unique().references(() => users.id),
    type: customerType().notNull().default('individual'),
    name: text().notNull(),
    companyName: text(),
    taxId: text(),
    tradeRegister: text(),
    email: text(),
    phone: text(),
    internalNotes: text(),
    source: customerSource().notNull().default('web'),
    anonymizedAt: at(),
    archivedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('customers_phone_idx').on(t.phone), index('customers_email_idx').on(t.email), index('customers_name_idx').on(t.name)],
);

export const consentPurpose = pgEnum('consent_purpose', ['terms', 'privacy', 'marketing_email', 'marketing_sms']);

/** Historique des consentements, en ajout seul. L'état courant est la dernière ligne par finalité. */
export const consentRecords = pgTable(
  'consent_records',
  {
    id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    customerId: uuid().notNull().references(() => customers.id),
    purpose: consentPurpose().notNull(),
    granted: boolean().notNull(),
    source: text().notNull(),
    recordedAt: createdAt(),
  },
  (t) => [index('consent_records_customer_idx').on(t.customerId, t.purpose, t.id)],
);
