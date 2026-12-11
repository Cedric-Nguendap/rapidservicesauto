import { index, integer, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, id } from '@/platform/db/columns';

export const mediaVisibility = pgEnum('media_visibility', ['public', 'private']);

export const mediaAssets = pgTable(
  'media_assets',
  {
    id: id(),
    visibility: mediaVisibility().notNull(),
    objectKey: text().notNull().unique(),
    context: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    sizeBytes: integer().notNull(),
    ownerUserId: uuid(),
    deletedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index('media_assets_context_idx').on(t.context, t.createdAt)],
);
