import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '@/modules/identity/infra/schema';
import { at } from '@/platform/db/columns';

/**
 * Opérations saisies sans connexion puis envoyées par les appareils. L'identifiant vient de l'appareil : c'est lui
 * qui garantit qu'une opération renvoyée deux fois n'est appliquée qu'une seule fois.
 */
export const offlineOperations = pgTable(
  'offline_operations',
  {
    id: uuid().primaryKey(),
    userId: uuid().notNull().references(() => users.id),
    type: text().notNull(),
    payload: jsonb().notNull(),
    /** applied | conflict (à traiter) | dismissed (classée sans suite) */
    status: text().notNull(),
    /** Numéro de la commande ou de l'intervention concernée. */
    reference: text(),
    error: text(),
    /** Heure de la saisie, d'après l'horloge de l'appareil. */
    performedAt: timestamp({ withTimezone: true }).notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    resolvedBy: uuid().references(() => users.id),
    resolvedAt: at(),
    resolution: text(),
  },
  (t) => [
    index('offline_operations_status_idx').on(t.status, t.receivedAt),
    check('offline_operations_status_check', sql`${t.status} in ('applied', 'conflict', 'dismissed')`),
  ],
);
