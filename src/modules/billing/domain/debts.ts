/**
 * Règles des impayés : reste à payer, échéance, relances. Pur (sans base), partagé par le serveur et les tests.
 * Une date « jour » s'écrit AAAA-MM-JJ (jour du garage, fuseau du serveur).
 */
import { format, money } from '@/platform/money';

/** Nombre maximal de relances automatiques par facture. */
export const MAX_PAYMENT_REMINDERS = 3;

const DAY = 86_400_000;

/** Ajoute des jours à une date AAAA-MM-JJ. */
export function addDaysTo(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Jour AAAA-MM-JJ d'un instant, dans le fuseau donné. */
export const dayOf = (instant: Date, timeZone = 'Africa/Libreville') =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

export interface ReminderState {
  /** Reste à payer. */
  due: bigint;
  issuedDay: string;
  dueDate: string | null;
  remindersSent: number;
  lastReminderDay: string | null;
}

/**
 * Jour de la prochaine relance, ou null s'il n'y en a plus (facture réglée, plafond atteint, relances coupées).
 * Première relance : à l'échéance, sinon `everyDays` jours après la facture. Suivantes : tous les `everyDays` jours.
 */
export function nextReminderDay(state: ReminderState, everyDays: number | null): string | null {
  if (!everyDays || state.due <= 0n || state.remindersSent >= MAX_PAYMENT_REMINDERS) return null;
  if (state.remindersSent === 0 || !state.lastReminderDay) return state.dueDate ?? addDaysTo(state.issuedDay, everyDays);
  return addDaysTo(state.lastReminderDay, everyDays);
}

/** En retard : un reste à payer et une échéance passée. */
export const isOverdue = (due: bigint, dueDate: string | null, today: string) => due > 0n && !!dueDate && dueDate < today;

/** Vérifie un montant encaissé : entier, au moins 1 FCFA, jamais plus que le reste à payer. */
export function checkCollectAmount(amount: bigint, due: bigint): string | null {
  if (due <= 0n) return 'Cette facture est déjà réglée.';
  if (amount <= 0n) return 'Le montant encaissé doit être d’au moins 1 FCFA.';
  if (amount > due) return `Le montant dépasse le reste à payer (${format(money(due))}).`;
  return null;
}

/** Vérifie une échéance AAAA-MM-JJ : date valide, pas dans le passé. */
export function checkDueDate(day: string | null, today: string): string | null {
  if (day === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00Z`))) return 'Date d’échéance invalide.';
  if (day < today) return 'L’échéance ne peut pas être dans le passé.';
  return null;
}
