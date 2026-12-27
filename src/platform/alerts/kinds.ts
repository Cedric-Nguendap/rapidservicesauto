/**
 * Types d'alertes du personnel. Partagé par le serveur et le navigateur (pas de `server-only`).
 */
export const ALERT_KINDS = {
  order: 'Nouvelle commande',
  payment: 'Paiement reçu',
  appointment: 'Rendez-vous',
  request: 'Demande client',
  quote: 'Devis',
  return: 'Retour',
  review: 'Avis client',
  intervention: 'Atelier',
  delivery: 'Livraison',
  stock: 'Stock',
  system: 'Système',
} as const;

export type AlertKind = keyof typeof ALERT_KINDS;

/** Forme transmise au navigateur. */
export interface StaffAlert {
  id: string;
  kind: AlertKind;
  title: string;
  body: string | null;
  url: string;
  createdAt: string;
}
