import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Battements de cœur des processus de fond (worker).
 * Permet à /api/health de signaler un worker arrêté, sans outil de monitoring externe.
 */
export const systemHeartbeats = pgTable('system_heartbeats', {
  name: text().primaryKey(),
  lastSeenAt: timestamp({ withTimezone: true }).notNull(),
  details: text(),
});
