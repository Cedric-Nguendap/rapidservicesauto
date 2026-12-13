import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id } from '@/platform/db/columns';

/**
 * Alertes du personnel (nouvelle commande, rendez-vous demandé…), diffusées en temps réel au back-office.
 * Chaque alerte n'est visible que des membres ayant la permission indiquée.
 */
export const staffAlerts = pgTable(
  'staff_alerts',
  {
    /** UUIDv7 : l'ordre des identifiants suit l'ordre de création (reprise après reconnexion). */
    id: id(),
    kind: text().notNull(),
    title: text().notNull(),
    body: text(),
    url: text().notNull(),
    permission: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('staff_alerts_created_idx').on(t.createdAt)],
);

/** Dernière alerte lue par chaque membre du personnel (les suivantes sont « non lues »). */
export const staffAlertReads = pgTable('staff_alert_reads', {
  userId: uuid().primaryKey(),
  lastReadId: uuid().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
