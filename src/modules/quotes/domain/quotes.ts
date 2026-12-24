/** Règles des devis (pures) : lignes, totaux, cycle de vie. */

export const QUOTE_STATUSES = {
  draft: 'Brouillon',
  sent: 'Envoyé',
  accepted: 'Accepté',
  rejected: 'Refusé',
  expired: 'Expiré',
  cancelled: 'Annulé',
  converted: 'Transformé',
} as const;
export type QuoteStatus = keyof typeof QUOTE_STATUSES;

export const QUOTE_KINDS = { workshop: 'Atelier (main-d’œuvre et pièces)', parts_only: 'Pièces seules' } as const;
export type QuoteKind = keyof typeof QUOTE_KINDS;

export const LINE_TYPES = { labor: 'Main-d’œuvre', part: 'Pièce', fee: 'Frais', discount: 'Remise' } as const;
export type QuoteLineType = keyof typeof LINE_TYPES;

export const DECISION_CHANNELS = { online: 'En ligne', counter: 'Au comptoir', phone: 'Par téléphone' } as const;
export type DecisionChannel = keyof typeof DECISION_CHANNELS;

export interface QuoteLineInput {
  lineType: QuoteLineType;
  description: string;
  /** Quantité décimale, deux chiffres après la virgule au plus (« 1.5 » heure). */
  quantity: string;
  /** Prix unitaire hors taxes, positif (une remise est soustraite). La TVA s’ajoute au total. */
  unitPrice: bigint;
  serviceId: string | null;
  variantId: string | null;
}

/** Quantité « 1.5 » → 150 (centièmes) ; `null` si invalide ou nulle. */
export function quantityHundredths(quantity: string): bigint | null {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(quantity.trim());
  if (!match) return null;
  const value = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return value > 0n ? value : null;
}

/** Montant d'une ligne, arrondi au franc (demi vers le haut) ; négatif pour une remise. */
export function lineTotal(line: Pick<QuoteLineInput, 'lineType' | 'quantity' | 'unitPrice'>): bigint {
  const q = quantityHundredths(line.quantity);
  if (q === null) throw new Error('Quantité invalide');
  const total = (q * line.unitPrice + 50n) / 100n;
  return line.lineType === 'discount' ? -total : total;
}

export interface QuoteTotals { labor: bigint; parts: bigint; fees: bigint; discount: bigint; grandTotal: bigint }

export function quoteTotals(lines: Pick<QuoteLineInput, 'lineType' | 'quantity' | 'unitPrice'>[]): QuoteTotals {
  const sum = (type: QuoteLineType) => lines.filter((l) => l.lineType === type).reduce((s, l) => s + lineTotal(l), 0n);
  const totals = { labor: sum('labor'), parts: sum('part'), fees: sum('fee'), discount: -sum('discount') };
  return { ...totals, grandTotal: totals.labor + totals.parts + totals.fees - totals.discount };
}

/** Erreurs de saisie par ligne (index → message), vide si tout est valide. */
export function checkLines(lines: QuoteLineInput[]): Record<number, string> {
  const errors: Record<number, string> = {};
  lines.forEach((l, i) => {
    if (!l.description.trim()) errors[i] = 'Désignation obligatoire';
    else if (quantityHundredths(l.quantity) === null) errors[i] = 'Quantité invalide';
    else if (l.unitPrice < 0n) errors[i] = 'Prix invalide';
    else if (l.lineType === 'part' && l.serviceId) errors[i] = 'Une pièce ne peut pas être liée à une prestation';
  });
  return errors;
}

/** Un devis envoyé peut être accepté tant qu'il n'a pas expiré (date de validité incluse, heure de Libreville). */
export const isExpired = (validUntil: string, today: string) => validUntil < today;

/** Statuts depuis lesquels une nouvelle version peut être préparée. */
export const REVISABLE: QuoteStatus[] = ['sent', 'rejected', 'expired'];
