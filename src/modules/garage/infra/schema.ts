import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgEnum, pgTable, smallint, text, time, uuid } from 'drizzle-orm/pg-core';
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
