import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Paramètres métier administrables (« configurable = géré par l'admin dans son panel », décision V4).
 * Chaque clé est validée par un schéma Zod déclaré dans le registre (settings/registry.ts).
 */
export const siteSettings = pgTable('site_settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  // La clé étrangère vers users sera ajoutée avec le module identity (lot 1.2).
  updatedBy: uuid(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
