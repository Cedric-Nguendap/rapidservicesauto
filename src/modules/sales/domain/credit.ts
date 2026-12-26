/** Vente à crédit (paiement différé) : règles pures. */

/** Délai de paiement par défaut quand la fiche du client n'en précise pas. */
export const DEFAULT_PAYMENT_TERMS_DAYS = 30;

export interface CreditTerms {
  /** Le client peut emporter et payer plus tard. */
  allowed: boolean;
  /** Encours maximal (factures non réglées + commandes à crédit pas encore facturées) ; null : sans plafond. */
  limit: bigint | null;
  /** Délai de paiement en jours après la remise ; null : délai par défaut. */
  termsDays: number | null;
}

/**
 * Motif de refus d'une vente à crédit, ou null si elle est possible.
 * `exposure` : encours actuel du client ; `amount` : montant de la nouvelle commande.
 */
export function creditRefusal(terms: CreditTerms | null, exposure: bigint, amount: bigint, format: (v: bigint) => string): string | null {
  if (!terms?.allowed) return 'Ce client n’est pas autorisé à payer plus tard : activez le paiement différé sur sa fiche.';
  if (terms.limit !== null && exposure + amount > terms.limit) {
    const left = terms.limit > exposure ? terms.limit - exposure : 0n;
    return `Plafond de crédit dépassé : encours ${format(exposure)} sur ${format(terms.limit)} (disponible : ${format(left)}).`;
  }
  return null;
}

/** Délai de paiement effectif (jours). */
export const paymentTerms = (terms: CreditTerms | null) => terms?.termsDays ?? DEFAULT_PAYMENT_TERMS_DAYS;
