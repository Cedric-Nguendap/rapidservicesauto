import type { Phase } from '@/modules/interventions';
import type { Tone } from '@/ui/display';

/** Couleur de la pastille de phase d'une intervention. */
export const PHASE_TONES: Record<Phase, Tone> = {
  intake: 'info', diagnosis: 'info', awaiting_approval: 'warning', awaiting_parts: 'warning', in_progress: 'dark',
  done: 'success', ready: 'success', released: 'neutral', cancelled: 'neutral',
};

/** Libellé du bouton qui fait passer à une phase. */
export const PHASE_ACTIONS: Record<Phase, string> = {
  intake: 'Réception', diagnosis: 'Commencer le diagnostic', awaiting_approval: 'Attendre l’accord du client', awaiting_parts: 'En attente de pièces',
  in_progress: 'Commencer la réparation', done: 'Travaux terminés', ready: 'Véhicule prêt', released: 'Restituer le véhicule', cancelled: 'Annuler l’intervention',
};

export const MEDIA_PHASES = { before: 'Avant', diagnosis: 'Diagnostic', during: 'Pendant', after: 'Après' } as const;

/** Couleur de la pastille d'état d'une pièce. */
export const PART_TONES = { planned: 'warning', reserved: 'info', consumed: 'success', returned: 'neutral', cancelled: 'neutral' } as const satisfies Record<string, Tone>;
