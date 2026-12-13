/** Libellés des paiements, en français. */

export const PAYMENT_RECORD_STATUS_LABELS: Record<string, string> = {
  initiated: 'Initié', submitted: 'Envoyé à l’opérateur', pending: 'En attente', completed: 'Réussi', failed: 'Échoué', expired: 'Expiré', cancelled: 'Annulé',
};
export const PAYMENT_RECORD_STATUS_TONES: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  initiated: 'info', submitted: 'info', pending: 'info', completed: 'success', failed: 'danger', expired: 'neutral', cancelled: 'neutral',
};
/** Encaissements saisis par le personnel (comptoir de l'atelier). */
export const COUNTER_METHOD_LABELS = {
  cash_counter: 'Espèces', card_terminal: 'Carte bancaire (TPE)', bank_transfer: 'Virement', other: 'Autre',
} as const;
export type CounterMethod = keyof typeof COUNTER_METHOD_LABELS;
export const REFUND_STATUS_LABELS: Record<string, string> = {
  requested: 'Demandé', submitted: 'Envoyé', completed: 'Effectué', failed: 'Échoué', rejected: 'Refusé',
};
export const RECONCILIATION_ISSUE_LABELS: Record<string, string> = {
  missing_provider: 'Inconnu de l’opérateur', status_mismatch: 'Statut différent', amount_mismatch: 'Montant différent', stuck: 'Sans réponse depuis plus de 24 h',
};

/** Motifs d'échec PawaPay traduits pour le client. */
const FAILURES: Record<string, string> = {
  INSUFFICIENT_BALANCE: 'solde insuffisant sur le compte Mobile Money.',
  PAYMENT_NOT_APPROVED: 'le paiement n’a pas été validé sur le téléphone.',
  PAYER_NOT_FOUND: 'ce numéro n’a pas de compte Mobile Money chez cet opérateur.',
  PAYER_LIMIT_REACHED: 'plafond de paiement atteint sur ce compte.',
  WALLET_LIMIT_REACHED: 'plafond du porte-monnaie atteint.',
  PAYMENT_IN_PROGRESS: 'un autre paiement est déjà en cours sur ce numéro.',
  CUSTOMER_NOT_ELIGIBLE: 'ce compte ne peut pas effectuer ce paiement.',
  INVALID_PHONE_NUMBER: 'numéro de téléphone invalide.',
  AMOUNT_OUT_OF_BOUNDS: 'montant hors des limites de l’opérateur.',
  PROVIDER_TEMPORARILY_UNAVAILABLE: 'l’opérateur est momentanément indisponible.',
  NOT_FOUND: 'l’opérateur n’a pas reçu la demande de paiement.',
};
export const failureLabel = (code: string | null | undefined) => (code && FAILURES[code]) || 'le paiement n’a pas abouti.';

/** Numéro au format PawaPay : chiffres seuls, indicatif 241 compris. */
export function toMsisdn(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('241') ? digits.slice(3) : digits.replace(/^0/, '');
  return /^\d{8}$/.test(local) ? `241${local}` : null;
}

export const maskMsisdn = (msisdn: string | null | undefined) => (msisdn ? `${msisdn.slice(0, 5)}•••${msisdn.slice(-2)}` : null);

/** Délai avant la prochaine vérification d'un paiement en attente, selon son âge. Null : on arrête d'interroger. */
export function nextCheckDelayMs(ageMs: number): number | null {
  if (ageMs < 2 * 60_000) return 10_000;
  if (ageMs < 10 * 60_000) return 30_000;
  if (ageMs < 60 * 60_000) return 2 * 60_000;
  if (ageMs < 24 * 3_600_000) return 15 * 60_000;
  return null;
}
