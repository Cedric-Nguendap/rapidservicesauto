import 'server-only';
import { sql } from 'drizzle-orm';
import type { Transaction } from '@/platform/db/client';
import { documentSequences } from './schema';

/**
 * Attribue le numéro suivant d'une série : « CMD-2026-000123 ».
 * Dans la transaction appelante : un échec ne consomme aucun numéro, la numérotation reste continue.
 */
export async function nextNumber(tx: Transaction, series: string, date = new Date()): Promise<string> {
  const year = Number(new Intl.DateTimeFormat('fr-FR', { year: 'numeric', timeZone: 'Africa/Libreville' }).format(date));
  const [row] = await tx
    .insert(documentSequences)
    .values({ series, year, lastValue: 1n })
    .onConflictDoUpdate({
      target: [documentSequences.series, documentSequences.year],
      set: { lastValue: sql`${documentSequences.lastValue} + 1` },
    })
    .returning({ value: documentSequences.lastValue });
  return `${series}-${year}-${row!.value.toString().padStart(6, '0')}`;
}
