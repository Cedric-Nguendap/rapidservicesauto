/** Règles de l'atelier (pures) : phases, transitions, droits du mécanicien. */

export const PHASES = {
  intake: 'Réception',
  diagnosis: 'Diagnostic',
  awaiting_approval: 'Attente d’accord client',
  awaiting_parts: 'Attente de pièces',
  in_progress: 'Réparation',
  done: 'Travaux terminés',
  ready: 'Prêt à restituer',
  released: 'Restitué',
  cancelled: 'Annulé',
} as const;
export type Phase = keyof typeof PHASES;

/** Libellés montrés au client (espace client, SMS). */
export const CUSTOMER_PHASES: Record<Phase, string> = {
  intake: 'Véhicule réceptionné',
  diagnosis: 'Diagnostic en cours',
  awaiting_approval: 'Devis en attente de votre accord',
  awaiting_parts: 'En attente de pièces',
  in_progress: 'Réparation en cours',
  done: 'Contrôle final',
  ready: 'Prêt : vous pouvez venir le récupérer',
  released: 'Restitué',
  cancelled: 'Annulé',
};

const TRANSITIONS: Record<Phase, Phase[]> = {
  intake: ['diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'cancelled'],
  diagnosis: ['awaiting_approval', 'awaiting_parts', 'in_progress', 'cancelled'],
  awaiting_approval: ['awaiting_parts', 'in_progress', 'cancelled'],
  awaiting_parts: ['in_progress', 'cancelled'],
  in_progress: ['awaiting_parts', 'done', 'cancelled'],
  done: ['in_progress', 'ready'],
  ready: ['in_progress', 'released'],
  released: [],
  cancelled: [],
};

export const nextPhases = (from: Phase): Phase[] => TRANSITIONS[from];
export const canMove = (from: Phase, to: Phase) => TRANSITIONS[from].includes(to);

/** Étapes qu'un mécanicien peut franchir lui-même sur une intervention qui lui est affectée. */
const MECHANIC_TARGETS: Phase[] = ['diagnosis', 'awaiting_parts', 'in_progress', 'done'];
export const mechanicCanMove = (from: Phase, to: Phase) => canMove(from, to) && MECHANIC_TARGETS.includes(to) && from !== 'awaiting_approval';

/** Phases « au garage » : le véhicule est présent et l'intervention reste ouverte. */
export const OPEN_PHASES: Phase[] = ['intake', 'diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'done', 'ready'];

/** Le client est prévenu à ces étapes. */
export const NOTIFIED_PHASES: Phase[] = ['awaiting_parts', 'in_progress', 'ready'];

export type QuoteState = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'cancelled' | 'converted' | null;

/**
 * Sortie de l'attente d'accord : il faut un devis accepté, sauf dérogation motivée d'un responsable.
 * Renvoie le message d'erreur, ou `null` si le passage est permis.
 */
export function approvalGate(from: Phase, to: Phase, quote: QuoteState, override: string | null): string | null {
  if (from !== 'awaiting_approval' || to === 'cancelled') return null;
  if (quote === 'accepted' || quote === 'converted') return null;
  return override ? null : 'Le devis n’est pas accepté. Indiquez le motif pour poursuivre sans accord écrit.';
}

/** Durée arrondie à la minute supérieure (une minute minimum). */
export const minutesBetween = (start: Date, end: Date) => Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 60_000));

/** « 1 h 05 », « 45 min ». */
export function formatMinutes(total: number): string {
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
