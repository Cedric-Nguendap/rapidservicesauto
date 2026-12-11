/**
 * Heure légale du Gabon : UTC+1 toute l'année (pas d'heure d'été).
 * Les champs « date et heure » des formulaires sont saisis à l'heure de Libreville,
 * quel que soit le fuseau du serveur.
 */
const OFFSET_MS = 3_600_000;

/** « 2026-12-11T08:30 » (heure de Libreville) → instant UTC. */
export function parseLocalDateTime(value: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2] ?? '00:00'}:00+01:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Instant → valeur d'un champ `datetime-local`, à l'heure de Libreville. */
export const toLocalInput = (date: Date | null | undefined): string | undefined =>
  date ? new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 16) : undefined;
