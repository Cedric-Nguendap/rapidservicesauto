import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, integer, pgEnum, pgTable, primaryKey, smallint, text, time, uuid } from 'drizzle-orm/pg-core';
import { customers, customerVehicles } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { mediaAssets } from '@/modules/media/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const garagePricingType = pgEnum('garage_pricing_type', ['fixed', 'indicative', 'on_quote']);
export const garageResourceType = pgEnum('garage_resource_type', ['lift', 'diagnostic_station', 'alignment_bench', 'generic']);

/** Prestations de l'atelier (catalogue public et base des rendez-vous et devis). */
export const garageServices = pgTable('garage_services', {
  id: id(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  shortDescription: text(),
  /** Texte brut, paragraphes séparés par des lignes vides. */
  description: text(),
  pricingType: garagePricingType().notNull(),
  price: amount(),
  durationMinutes: integer(),
  conditions: text(),
  bookableOnline: boolean().notNull().default(false),
  /** Type de poste nécessaire ; vide = n'importe quel poste actif. */
  requiredResourceType: garageResourceType(),
  imageMediaId: uuid().references(() => mediaAssets.id),
  isActive: boolean().notNull().default(true),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check('garage_services_price_chk', sql`(${t.pricingType} = 'on_quote' AND ${t.price} IS NULL) OR (${t.pricingType} <> 'on_quote' AND ${t.price} > 0)`),
  check('garage_services_duration_chk', sql`${t.durationMinutes} IS NULL OR ${t.durationMinutes} > 0`),
  check('garage_services_bookable_chk', sql`NOT ${t.bookableOnline} OR ${t.durationMinutes} IS NOT NULL`),
  index('garage_services_active_idx').on(t.position).where(sql`${t.isActive}`),
]);

/** Horaires d'ouverture de l'atelier : plusieurs plages possibles par jour (1 = lundi … 7 = dimanche). */
export const businessHours = pgTable('business_hours', {
  id: id(),
  weekday: smallint().notNull(),
  opensAt: time().notNull(),
  closesAt: time().notNull(),
}, (t) => [
  check('business_hours_weekday_chk', sql`${t.weekday} BETWEEN 1 AND 7`),
  check('business_hours_range_chk', sql`${t.opensAt} < ${t.closesAt}`),
]);

/** Fermetures exceptionnelles (jours fériés, congés, inventaire…). */
export const garageClosures = pgTable('garage_closures', {
  id: id(),
  startsAt: at().notNull(),
  endsAt: at().notNull(),
  reason: text().notNull(),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [check('garage_closures_range_chk', sql`${t.startsAt} < ${t.endsAt}`), index('garage_closures_end_idx').on(t.endsAt)]);

/** Postes de travail : ponts, banc de diagnostic… Chaque rendez-vous confirmé en occupe un. */
export const garageResources = pgTable('garage_resources', {
  id: id(),
  name: text().notNull(),
  type: garageResourceType().notNull(),
  isActive: boolean().notNull().default(true),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
});

export const appointmentStatus = pgEnum('appointment_status', ['requested', 'proposed', 'confirmed', 'checked_in', 'completed', 'cancelled', 'refused', 'no_show']);
export const appointmentSource = pgEnum('appointment_source', ['web', 'phone', 'counter']);

/**
 * Rendez-vous atelier. `startsAt`/`endsAt` = créneau en vigueur (demandé puis confirmé) ;
 * `proposedStartsAt` = autre horaire proposé par le garage, en attente de réponse du client.
 * Deux rendez-vous confirmés ne peuvent pas occuper le même poste au même moment (contrainte d'exclusion, migration 0013).
 */
export const appointments = pgTable('appointments', {
  id: id(),
  number: text().notNull().unique(),
  customerId: uuid().notNull().references(() => customers.id),
  customerVehicleId: uuid().references(() => customerVehicles.id),
  vehicleText: text(),
  contactName: text().notNull(),
  contactPhone: text().notNull(),
  contactEmail: text(),
  status: appointmentStatus().notNull().default('requested'),
  startsAt: at().notNull(),
  endsAt: at().notNull(),
  proposedStartsAt: at(),
  proposedEndsAt: at(),
  resourceId: uuid().references(() => garageResources.id),
  problemDescription: text(),
  internalNotes: text(),
  cancellationReason: text(),
  source: appointmentSource().notNull(),
  reminderSentAt: at(),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check('appointments_range_chk', sql`${t.startsAt} < ${t.endsAt}`),
  check('appointments_proposal_chk', sql`(${t.proposedStartsAt} IS NULL) = (${t.proposedEndsAt} IS NULL)`),
  index('appointments_starts_idx').on(t.startsAt),
  index('appointments_status_idx').on(t.status),
  index('appointments_customer_idx').on(t.customerId),
]);

export const appointmentServices = pgTable('appointment_services', {
  appointmentId: uuid().notNull().references(() => appointments.id, { onDelete: 'cascade' }),
  serviceId: uuid().notNull().references(() => garageServices.id),
}, (t) => [primaryKey({ columns: [t.appointmentId, t.serviceId] })]);

export const appointmentStatusHistory = pgTable('appointment_status_history', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  appointmentId: uuid().notNull().references(() => appointments.id, { onDelete: 'cascade' }),
  fromStatus: appointmentStatus(),
  toStatus: appointmentStatus().notNull(),
  changedBy: uuid().references(() => users.id),
  note: text(),
  createdAt: createdAt(),
}, (t) => [index('appointment_history_idx').on(t.appointmentId, t.createdAt)]);
