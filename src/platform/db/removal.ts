import 'server-only';
import { eq } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Transaction } from './client';

/** Résultat d'une demande de suppression : supprimé pour de bon, ou conservé (archivé, anonymisé…) pour l'historique. */
export type RemovalOutcome = 'deleted' | 'archived';

/** Code PostgreSQL d'une ligne encore référencée ailleurs (commande, mouvement de stock, facture…). */
const FOREIGN_KEY_VIOLATION = '23503';

export function isForeignKeyViolation(error: unknown): boolean {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === FOREIGN_KEY_VIOLATION) return true;
  }
  return false;
}

/**
 * Règle commune à tout le back-office : « Supprimer » efface vraiment ce qui n'a jamais servi ;
 * ce qui figure dans l'historique (commandes, stock, factures, devis…) est conservé et archivé.
 *
 * `remove` s'exécute dans un point de sauvegarde : si PostgreSQL refuse parce qu'une ligne y fait encore
 * référence, tout ce qu'il a fait est annulé et `archive` est appliqué à la place. Aucune référence ne peut
 * ainsi être oubliée, même ajoutée plus tard par un autre module.
 */
export async function deleteOrArchive(tx: Transaction, remove: (sp: Transaction) => Promise<void>, archive: () => Promise<void>): Promise<RemovalOutcome> {
  try {
    await tx.transaction(async (sp) => remove(sp));
    return 'deleted';
  } catch (error) {
    if (!isForeignKeyViolation(error)) throw error;
    await archive();
    return 'archived';
  }
}

type Deactivatable = PgTable & { id: PgColumn; isActive: PgColumn };

/**
 * Variante la plus courante : supprime la ligne (après `beforeDelete`, ex. ses lignes filles sans valeur
 * d'historique) ou, si elle est encore référencée, la désactive (`isActive = false`).
 */
export function deleteOrDeactivate(tx: Transaction, table: Deactivatable, id: string, beforeDelete?: (sp: Transaction) => Promise<void>): Promise<RemovalOutcome> {
  return deleteOrArchive(tx, async (sp) => {
    await beforeDelete?.(sp);
    await sp.delete(table).where(eq(table.id, id));
  }, async () => {
    await tx.update(table).set({ isActive: false } as never).where(eq(table.id, id));
  });
}

/** Message standard : « X supprimé. » ou « X désactivé : <raison>. » */
export const removalMessage = (outcome: RemovalOutcome, subject: string, whyKept: string, feminine = false) =>
  outcome === 'deleted' ? `${subject} supprimé${feminine ? 'e' : ''}.` : `${subject} désactivé${feminine ? 'e' : ''} : ${whyKept}.`;
