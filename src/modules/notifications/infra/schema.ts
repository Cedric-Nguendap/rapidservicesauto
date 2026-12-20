import { bigint, boolean, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { HeaderFormat, TemplateButton } from '@/integrations/whatsapp/types';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';
import type { AttachmentKind } from '../domain/whatsapp';

export const notificationChannel = pgEnum('notification_channel', ['email', 'sms', 'whatsapp']);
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
    /** Retours du fournisseur (WhatsApp) : reçu sur le téléphone, puis lu. */
    deliveredAt: at(),
    readAt: at(),
    /** Document à joindre, généré au moment de l'envoi. */
    attachment: jsonb().$type<{ kind: AttachmentKind; id: string }>(),
    /** WhatsApp choisi à la place du SMS : en cas d'échec, le SMS part. */
    smsFallback: boolean().notNull().default(false),
    /** Clé anti-doublon et fichier déposé, conservés d'un essai à l'autre. */
    providerState: jsonb().$type<{ key: string; fileId?: string }>(),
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

/**
 * Modèles WhatsApp. `status` : statut Meta (APPROVED, PENDING, REJECTED, PAUSED, DISABLED) ou local :
 * SUBMITTING (soumission en cours), ERROR (soumission refusée), MISSING (disparu chez le fournisseur).
 */
export const whatsappTemplates = pgTable(
  'whatsapp_templates',
  {
    id: id(),
    name: text().notNull(),
    language: text().notNull(),
    category: text().notNull(),
    status: text().notNull(),
    reason: text(),
    headerFormat: text().$type<HeaderFormat>().notNull().default('NONE'),
    headerText: text(),
    /** Texte avec variables numérotées, tel que Meta l'a reçu. */
    body: text().notNull(),
    bodyVariables: integer().notNull().default(0),
    footer: text(),
    buttons: jsonb().$type<TemplateButton[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('whatsapp_templates_name_language_uq').on(t.name, t.language)],
);

/** À quoi sert chaque modèle : un événement, avec ou sans fichier, et l'ordre de ses variables. */
export const whatsappBindings = pgTable(
  'whatsapp_bindings',
  {
    id: id(),
    eventCode: text().notNull(),
    withFile: boolean().notNull(),
    templateId: uuid().notNull().references(() => whatsappTemplates.id, { onDelete: 'cascade' }),
    variables: jsonb().$type<string[]>().notNull(),
    headerVariable: text(),
    updatedBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('whatsapp_bindings_event_file_uq').on(t.eventCode, t.withFile)],
);
