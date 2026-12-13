import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Configuration des services externes (stockage, e-mail, SMS, paiement), saisie dans le back-office.
 * Les valeurs secrètes (jetons, mots de passe, clés) sont chiffrées (AES-256-GCM) dans `secrets`.
 */
export const integrationConfigs = pgTable('integration_configs', {
  code: text().primaryKey(),
  driver: text().notNull(),
  /** Valeurs non secrètes (serveur, compartiment, expéditeur…). */
  settings: jsonb().$type<Record<string, string | number | boolean>>().notNull().default({}),
  /** Valeurs secrètes chiffrées : `iv.tag.données` en base64url. */
  secrets: text(),
  updatedBy: uuid(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
