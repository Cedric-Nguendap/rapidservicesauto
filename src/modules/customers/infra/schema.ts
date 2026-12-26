import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { fuelType, vehicleEngines, vehicleMakes, vehicleModels } from '@/modules/vehicles/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { deliveryZones } from '@/modules/fulfillment/infra/schema';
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
    /** Paiement différé (vente à crédit) autorisé par un responsable des paiements. */
    creditAllowed: boolean().notNull().default(false),
    /** Encours maximal en FCFA ; vide : sans plafond. */
    creditLimit: bigint({ mode: 'bigint' }),
    /** Délai de paiement en jours ; vide : délai par défaut. */
    paymentTermsDays: integer(),
    source: customerSource().notNull().default('web'),
    anonymizedAt: at(),
    archivedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('customers_phone_idx').on(t.phone), index('customers_email_idx').on(t.email), index('customers_name_idx').on(t.name)],
);

/** Adresses de livraison. Repère et quartier sont essentiels au Gabon, la rue est souvent absente. */
export const addresses = pgTable(
  'addresses',
  {
    id: id(),
    customerId: uuid().notNull().references(() => customers.id),
    label: text(),
    recipientName: text().notNull(),
    phone: text().notNull(),
    city: text().notNull(),
    district: text(),
    landmark: text(),
    street: text(),
    additionalInfo: text(),
    /** Zone de livraison choisie par le client : fixe les frais. */
    deliveryZoneId: uuid().references(() => deliveryZones.id),
    isDefault: boolean().notNull().default(false),
    archivedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('addresses_customer_idx').on(t.customerId)],
);

/** Véhicules du client : rattachés au référentiel si possible, sinon saisis librement. */
export const customerVehicles = pgTable(
  'customer_vehicles',
  {
    id: id(),
    customerId: uuid().notNull().references(() => customers.id),
    makeId: uuid().references(() => vehicleMakes.id),
    modelId: uuid().references(() => vehicleModels.id),
    engineId: uuid().references(() => vehicleEngines.id),
    makeText: text(),
    modelText: text(),
    year: integer(),
    fuel: fuelType(),
    registrationPlate: text(),
    vin: text(),
    nickname: text(),
    mileage: integer(),
    archivedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('customer_vehicles_customer_idx').on(t.customerId),
    uniqueIndex('customer_vehicles_plate_uq').on(t.customerId, t.registrationPlate).where(sql`${t.archivedAt} is null and ${t.registrationPlate} is not null`),
  ],
);

export const consentPurpose = pgEnum('consent_purpose', ['terms', 'privacy', 'marketing_email', 'marketing_sms', 'marketing_whatsapp']);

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
