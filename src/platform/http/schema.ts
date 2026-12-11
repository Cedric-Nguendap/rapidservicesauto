import { integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/** Compteurs de limitation de débit (fenêtre fixe). Purgés par la tâche system.cleanup. */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text().notNull(),
    windowStart: timestamp({ withTimezone: true }).notNull(),
    count: integer().notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
