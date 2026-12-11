import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { users } from '@/modules/identity/infra/schema';
import { mediaAssets } from '@/modules/media/infra/schema';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';

export const contentKind = pgEnum('content_kind', ['page', 'article']);
export const contentStatus = pgEnum('content_status', ['draft', 'published', 'archived']);

/** Pages d'information (CGV, livraison…) et articles « Conseils ». Corps en HTML assaini. */
export const contentPages = pgTable(
  'content_pages',
  {
    id: id(),
    kind: contentKind().notNull(),
    slug: text().notNull().unique(),
    title: text().notNull(),
    excerpt: text(),
    body: text().notNull().default(''),
    topic: text(),
    coverMediaId: uuid().references(() => mediaAssets.id),
    seoDescription: text(),
    showInFooter: boolean().notNull().default(false),
    status: contentStatus().notNull().default('draft'),
    publishedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('content_pages_published_idx').on(t.kind, t.publishedAt).where(sql`${t.status} = 'published'`)],
);

/** Historique : une version par enregistrement, restaurable. */
export const contentVersions = pgTable('content_versions', {
  id: id(),
  pageId: uuid().notNull().references(() => contentPages.id, { onDelete: 'cascade' }),
  title: text().notNull(),
  excerpt: text(),
  body: text().notNull(),
  authorId: uuid().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('content_versions_page_idx').on(t.pageId, t.createdAt)]);

export const faqItems = pgTable('faq_items', {
  id: id(),
  question: text().notNull(),
  answer: text().notNull(),
  topic: text(),
  position: integer().notNull().default(0),
  isPublished: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const banners = pgTable('banners', {
  id: id(),
  title: text().notNull(),
  text: text(),
  ctaLabel: text(),
  href: text(),
  mediaId: uuid().references(() => mediaAssets.id),
  startsAt: at(),
  endsAt: at(),
  isActive: boolean().notNull().default(true),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
