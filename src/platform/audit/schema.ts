import { bigint, index, inet, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const auditActorType = pgEnum('audit_actor_type', ['user', 'system', 'webhook', 'job']);

/**
 * Journal d'audit des opérations sensibles (§21, §23-10).
 * Table en ajout seul : un trigger PostgreSQL refuse toute modification ou suppression
 * (migration 0001_platform_guards).
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    // La clé étrangère vers users sera ajoutée avec le module identity (lot 1.2).
    actorUserId: uuid(),
    actorType: auditActorType().notNull(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text().notNull(),
    changes: jsonb().$type<{ before?: unknown; after?: unknown; reason?: string }>(),
    ip: inet(),
    userAgent: text(),
    requestId: text(),
  },
  (table) => [
    index('audit_logs_entity_idx').on(table.entityType, table.entityId, table.occurredAt),
    index('audit_logs_actor_idx').on(table.actorUserId, table.occurredAt),
  ],
);
