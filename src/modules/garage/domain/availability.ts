/**
 * Calcul des créneaux de rendez-vous (pur, sans base de données).
 * Heure légale de Libreville : UTC+1 toute l'année (pas d'heure d'été).
 */

export const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'] as const;

/** Plage d'ouverture d'un jour de la semaine (1 = lundi … 7 = dimanche), heures locales « HH:MM ». */
export interface OpeningRange { weekday: number; opensAt: string; closesAt: string }
export interface Interval { start: Date; end: Date }
/** Occupation d'un poste (rendez-vous confirmé, intervention en cours…). */
export interface Booking extends Interval { resourceId: string | null }

export interface AvailabilityInput {
  hours: OpeningRange[];
  closures: Interval[];
  bookings: Booking[];
  /** Postes pouvant accueillir la prestation : un créneau reste libre tant qu'un poste l'est. */
  resourceIds: string[];
  durationMinutes: number;
  stepMinutes: number;
  /** Premier instant réservable (maintenant + délai minimum). */
  earliest: Date;
  /** Dernier jour proposé (inclus), « AAAA-MM-JJ ». */
  lastDay: string;
  /** Premier jour examiné, « AAAA-MM-JJ ». */
  firstDay: string;
}

export interface DaySlots { day: string; weekday: number; slots: Date[] }

const OFFSET = '+01:00';
const MINUTE = 60_000;

export const localInstant = (day: string, hm: string) => new Date(`${day}T${hm.slice(0, 5)}:00${OFFSET}`);
/** Jour local (AAAA-MM-JJ) d'un instant. */
export const localDay = (date: Date) => new Date(date.getTime() + 3600_000).toISOString().slice(0, 10);
/** Jour ISO de la semaine (1 = lundi … 7 = dimanche) d'un jour local. */
export const isoWeekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
export const toMinutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** Vérifie une grille horaire : plages valides et sans chevauchement dans une même journée. */
export function checkOpeningHours(hours: OpeningRange[]): string | null {
  for (const r of hours) {
    if (!Number.isInteger(r.weekday) || r.weekday < 1 || r.weekday > 7) return 'Jour de la semaine invalide.';
    if (!/^\d{2}:\d{2}/.test(r.opensAt) || !/^\d{2}:\d{2}/.test(r.closesAt)) return 'Heure invalide.';
    if (toMinutes(r.opensAt) >= toMinutes(r.closesAt)) return `${WEEKDAYS[r.weekday - 1]} : l’heure de fermeture doit suivre l’heure d’ouverture.`;
  }
  for (let d = 1; d <= 7; d++) {
    const day = hours.filter((r) => r.weekday === d).sort((a, b) => toMinutes(a.opensAt) - toMinutes(b.opensAt));
    for (let i = 1; i < day.length; i++) {
      if (toMinutes(day[i]!.opensAt) < toMinutes(day[i - 1]!.closesAt)) return `${WEEKDAYS[d - 1]} : deux plages se chevauchent.`;
    }
  }
  return null;
}

/**
 * Créneaux de début possibles, jour par jour. Un créneau est proposé si la prestation tient
 * entièrement dans une plage d'ouverture, ne touche aucune fermeture, et qu'au moins un poste
 * compatible est libre sur toute sa durée.
 */
export function computeAvailability(input: AvailabilityInput): DaySlots[] {
  const { durationMinutes, stepMinutes } = input;
  if (durationMinutes <= 0 || stepMinutes <= 0 || !input.resourceIds.length) return [];
  const resources = new Set(input.resourceIds);
  const result: DaySlots[] = [];
  for (let day = input.firstDay; day <= input.lastDay; day = addDays(day, 1)) {
    const weekday = isoWeekday(day);
    const slots: Date[] = [];
    for (const range of input.hours.filter((r) => r.weekday === weekday).sort((a, b) => toMinutes(a.opensAt) - toMinutes(b.opensAt))) {
      const close = localInstant(day, range.closesAt);
      for (let start = localInstant(day, range.opensAt); start.getTime() + durationMinutes * MINUTE <= close.getTime(); start = new Date(start.getTime() + stepMinutes * MINUTE)) {
        if (start < input.earliest) continue;
        const slot = { start, end: new Date(start.getTime() + durationMinutes * MINUTE) };
        if (input.closures.some((c) => overlaps(c, slot))) continue;
        const busy = new Set(input.bookings.filter((b) => overlaps(b, slot)).map((b) => b.resourceId));
        // Une occupation sans poste attribué bloque un poste quelconque.
        const unassigned = input.bookings.filter((b) => b.resourceId === null && overlaps(b, slot)).length;
        const free = [...resources].filter((r) => !busy.has(r)).length - unassigned;
        if (free > 0) slots.push(start);
      }
    }
    result.push({ day, weekday, slots });
  }
  return result;
}
