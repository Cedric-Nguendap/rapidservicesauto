import { bigint, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

/** Compteurs de numérotation continue, par série et par année. */
export const documentSequences = pgTable(
  'document_sequences',
  {
    series: text().notNull(),
    year: integer().notNull(),
    lastValue: bigint({ mode: 'bigint' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.series, t.year] })],
);
