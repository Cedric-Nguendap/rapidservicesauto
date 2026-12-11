import { bigint, boolean, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const notificationChannel = pgEnum('notification_channel', ['email', 'sms']);
export const notificationStatus = pgEnum('notification_status', ['queued', 'sending', 'sent', 'failed', 'skipped']);

/** Personnalisations de l'administrateur. Sans ligne : texte par défaut du catalogue d'événements. */
export const notificationTemplates = pgTable(
  'notification_templates',
  {
    id: id(),
    eventCode: text().notNull(),
    channel: notificationChannel().notNull(),
    subject: text(),
    body: text().notNull(),
    isActive: boolean().notNull().default(true),
    updatedBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('notification_templates_event_channel_uq').on(t.eventCode, t.channel)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    eventCode: text().notNull(),
    category: text().notNull(),
    channel: notificationChannel().notNull(),
    recipient: text().notNull(),
    customerId: uuid(),
    payload: jsonb().$type<Record<string, string>>().notNull(),
    dedupeKey: text().notNull().unique(),
    status: notificationStatus().notNull().default('queued'),
    skipReason: text(),
    sentAt: at(),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_status_idx').on(t.status, t.createdAt),
    index('notifications_customer_idx').on(t.customerId, t.createdAt),
  ],
);

export const notificationAttempts = pgTable(
  'notification_attempts',
  {
    id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    notificationId: uuid().notNull().references(() => notifications.id, { onDelete: 'cascade' }),
    providerCode: text().notNull(),
    attemptNumber: integer().notNull(),
    ok: boolean().notNull(),
    providerMessageId: text(),
    error: text(),
    createdAt: createdAt(),
  },
  (t) => [index('notification_attempts_notification_idx').on(t.notificationId)],
);
