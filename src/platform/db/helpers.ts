import 'server-only';
import { and, eq, ne } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { slugify } from '@/platform/validation';
import type { Executor } from './client';

/** Slug lisible et unique dans une table : « disque-de-frein », puis « disque-de-frein-2 »… */
export async function uniqueSlug(
  executor: Executor, table: PgTable & { id: PgColumn; slug: PgColumn }, text: string, excludeId?: string | null,
): Promise<string> {
  const base = slugify(text) || 'element';
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [taken] = await executor.select({ id: table.id }).from(table as PgTable)
      .where(and(eq(table.slug, slug), excludeId ? ne(table.id, excludeId) : undefined)).limit(1);
    if (!taken) return slug;
  }
}

/** Échappe les jokers SQL et entoure de %. */
export const contains = (text: string) => `%${text.replace(/[%_\\]/g, '\\$&')}%`;

/** Code de l'erreur PostgreSQL, y compris enveloppée par Drizzle. */
export const pgErrorCode = (error: unknown): string | undefined =>
  (error as { code?: string; cause?: { code?: string } } | null)?.cause?.code ?? (error as { code?: string } | null)?.code;
