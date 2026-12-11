/** Tarif de livraison : fonctions pures, sans accès à la base. */

export type RateRuleType = 'flat' | 'by_weight' | 'by_order_amount';

export interface RateRule {
  id: string;
  ruleType: RateRuleType;
  minWeightG: number | null;
  maxWeightG: number | null;
  minAmount: bigint | null;
  maxAmount: bigint | null;
  fee: bigint;
  freeAboveAmount: bigint | null;
  priority: number;
  isActive: boolean;
}

export interface ShippingQuote {
  fee: bigint;
  ruleId: string;
  /** Seuil de gratuité de la règle retenue, pour l'afficher au client. */
  freeAbove: bigint | null;
}

export const RATE_RULE_LABELS: Record<RateRuleType, string> = {
  flat: 'Forfait', by_weight: 'Selon le poids', by_order_amount: 'Selon le montant d’achat',
};

/** Bornes : minimum inclus, maximum inclus pour le poids, exclu pour le montant (tranches qui se suivent). */
function matches(rule: RateRule, ctx: { amount: bigint; weightG: number }): boolean {
  if (rule.ruleType === 'by_weight') {
    return (rule.minWeightG === null || ctx.weightG >= rule.minWeightG) && (rule.maxWeightG === null || ctx.weightG <= rule.maxWeightG);
  }
  if (rule.ruleType === 'by_order_amount') {
    return (rule.minAmount === null || ctx.amount >= rule.minAmount) && (rule.maxAmount === null || ctx.amount < rule.maxAmount);
  }
  return true;
}

/**
 * Frais de livraison d'une commande pour une zone. `null` : aucune règle ne couvre cette commande,
 * la zone ne la livre pas (jamais de tarif inventé).
 */
export function quoteShipping(rules: RateRule[], ctx: { amount: bigint; weightG: number }): ShippingQuote | null {
  const rule = rules
    .filter((r) => r.isActive && matches(r, ctx))
    .sort((a, b) => b.priority - a.priority)[0];
  if (!rule) return null;
  const free = rule.freeAboveAmount !== null && ctx.amount >= rule.freeAboveAmount;
  return { fee: free ? 0n : rule.fee, ruleId: rule.id, freeAbove: rule.freeAboveAmount };
}

/** Vérifie la cohérence d'une règle avant enregistrement. Renvoie un message d'erreur par champ. */
export function validateRule(rule: Omit<RateRule, 'id' | 'priority' | 'isActive'>): Record<string, string> {
  const errors: Record<string, string> = {};
  if (rule.fee < 0n) errors.fee = 'Montant invalide';
  if (rule.ruleType === 'by_weight') {
    if (rule.minWeightG === null && rule.maxWeightG === null) errors.minWeightG = 'Indiquez un poids minimum ou maximum';
    if (rule.minWeightG !== null && rule.maxWeightG !== null && rule.minWeightG > rule.maxWeightG) errors.maxWeightG = 'Doit dépasser le minimum';
  }
  if (rule.ruleType === 'by_order_amount') {
    if (rule.minAmount === null && rule.maxAmount === null) errors.minAmount = 'Indiquez un montant minimum ou maximum';
    if (rule.minAmount !== null && rule.maxAmount !== null && rule.minAmount >= rule.maxAmount) errors.maxAmount = 'Doit dépasser le minimum';
  }
  return errors;
}
