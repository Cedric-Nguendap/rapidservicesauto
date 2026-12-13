/** Programme de fidélité : règles pures. Les points sont des entiers ; les montants, des FCFA en bigint. */

export const LOYALTY_TYPES = ['earn', 'reverse', 'redeem', 'adjust'] as const;
export type LoyaltyType = (typeof LOYALTY_TYPES)[number];

export const LOYALTY_TYPE_LABELS: Record<LoyaltyType, string> = {
  earn: 'Points gagnés',
  reverse: 'Points retirés (remboursement)',
  redeem: 'Conversion en bon de réduction',
  adjust: 'Ajustement',
};

export interface LoyaltyRules {
  /** Montant dépensé (FCFA) pour gagner 1 point. */
  spendPerPoint: number;
  /** Valeur d'un point converti (FCFA). */
  pointValue: number;
}

/** Points gagnés sur un montant d'achat (hors livraison), arrondis à l'inférieur. */
export function pointsFor(amount: bigint, rules: LoyaltyRules): number {
  if (amount <= 0n) return 0;
  return Number(amount / BigInt(rules.spendPerPoint));
}

/**
 * Points à retirer après un remboursement : au prorata du montant remboursé, sans dépasser ce que la
 * commande a rapporté et n'a pas encore été retiré, ni le solde du client (jamais négatif).
 */
export function pointsToReverse(refunded: bigint, rules: LoyaltyRules, remainingFromOrder: number, balance: number): number {
  return Math.max(0, Math.min(pointsFor(refunded, rules), remainingFromOrder, balance));
}

/** Contrôle d'une conversion : renvoie le message d'erreur, ou `null`. */
export function checkRedeem(points: number, balance: number, minimum: number): string | null {
  if (!Number.isInteger(points) || points <= 0) return 'Indiquez un nombre de points entier.';
  if (points < minimum) return `Convertissez au moins ${minimum} points.`;
  if (points > balance) return 'Vous n’avez pas assez de points.';
  return null;
}

/** Valeur en FCFA d'un nombre de points. */
export const pointsValue = (points: number, rules: LoyaltyRules): bigint => BigInt(points) * BigInt(rules.pointValue);
