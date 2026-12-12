/** Cycle de vie d'un rendez-vous (pur). */

export const APPOINTMENT_STATUSES = {
  requested: 'Demandé',
  proposed: 'Nouvel horaire proposé',
  confirmed: 'Confirmé',
  checked_in: 'Véhicule arrivé',
  completed: 'Terminé',
  cancelled: 'Annulé',
  refused: 'Refusé',
  no_show: 'Absent',
} as const;
export type AppointmentStatus = keyof typeof APPOINTMENT_STATUSES;

export const APPOINTMENT_SOURCES = { web: 'Site', phone: 'Téléphone', counter: 'Comptoir' } as const;
export type AppointmentSource = keyof typeof APPOINTMENT_SOURCES;

/** Transitions permises ; toute autre est refusée. */
const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  requested: ['confirmed', 'proposed', 'refused', 'cancelled'],
  proposed: ['confirmed', 'cancelled', 'refused'],
  confirmed: ['checked_in', 'no_show', 'cancelled', 'proposed'],
  checked_in: ['completed'],
  completed: [],
  cancelled: [],
  refused: [],
  no_show: [],
};

export const canTransition = (from: AppointmentStatus, to: AppointmentStatus) => TRANSITIONS[from].includes(to);

/** Statuts qui occupent un créneau (le planning en tient compte). */
export const HOLDING_STATUSES = ['requested', 'proposed', 'confirmed', 'checked_in'] as const satisfies readonly AppointmentStatus[];
/** Statuts encore ouverts côté client. */
export const OPEN_STATUSES = ['requested', 'proposed', 'confirmed'] as const satisfies readonly AppointmentStatus[];

/**
 * Le client peut-il annuler lui-même ? Seulement un rendez-vous ouvert, et au plus tard
 * `noticeHours` heures avant (sans réglage : jusqu'à l'heure du rendez-vous).
 */
export function customerCanCancel(a: { status: AppointmentStatus; startsAt: Date }, noticeHours: number | null, now: Date): boolean {
  if (!(OPEN_STATUSES as readonly string[]).includes(a.status)) return false;
  return now.getTime() <= a.startsAt.getTime() - (noticeHours ?? 0) * 3600_000;
}
