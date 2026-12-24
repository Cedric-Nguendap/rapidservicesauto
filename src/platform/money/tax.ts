/**
 * TVA — règle retenue : les prix saisis dans le back-office sont hors taxes (HT).
 * Quand la TVA est activée (Paramètres › Facturation), son montant est ajouté au total
 * des commandes, devis et factures, et la boutique affiche les prix toutes taxes comprises.
 *
 * Le taux est exprimé en points de base (1800 = 18 %). `null` ou 0 = pas de TVA.
 * Arrondi : au plus proche, demi vers le haut (`roundHalfUp`), symétrique pour les montants négatifs.
 */
import { roundHalfUp } from './index';

export type VatRate = number | null;

/** Montant de TVA dû sur un montant hors taxes. */
export function vatOn(amountExclTax: bigint, rateBps: VatRate): bigint {
  if (!rateBps) return 0n;
  return roundHalfUp(amountExclTax * BigInt(rateBps), 10_000n);
}

/** Montant toutes taxes comprises correspondant à un montant hors taxes. */
export const withVat = (amountExclTax: bigint, rateBps: VatRate): bigint => amountExclTax + vatOn(amountExclTax, rateBps);

/** Part de taxe contenue dans un montant TTC (documents antérieurs, saisis TTC). */
export function vatWithin(amountInclTax: bigint, rateBps: VatRate): bigint {
  if (!rateBps) return 0n;
  return roundHalfUp(amountInclTax * BigInt(rateBps), 10_000n + BigInt(rateBps));
}

/** « 18 % » ; « 5,5 % » pour un taux non entier. */
export const vatRateLabel = (rateBps: number): string => `${(rateBps / 100).toLocaleString('fr-FR')} %`;

/** Totaux d'un document : `tax` est toujours la part de TVA contenue dans `total`. */
export interface TaxedTotal {
  /** Total hors taxes. */
  net: bigint;
  tax: bigint;
  /** Total dû, toutes taxes comprises. */
  total: bigint;
}

/**
 * Totaux d'un document à partir de la base de ses lignes.
 * `pricesIncludeTax` : documents antérieurs dont les lignes étaient saisies TTC.
 */
export function taxedTotal(base: bigint, rateBps: VatRate, pricesIncludeTax = false): TaxedTotal {
  if (pricesIncludeTax) {
    const tax = vatWithin(base, rateBps);
    return { net: base - tax, tax, total: base };
  }
  const tax = vatOn(base, rateBps);
  return { net: base, tax, total: base + tax };
}

/** Champs de TVA communs aux commandes, devis et factures. `taxTotal` : TVA contenue dans `grandTotal`. */
export interface DocumentTaxFields {
  grandTotal: bigint;
  taxTotal: bigint;
  taxRateBps: number | null;
  pricesIncludeTax: boolean;
}

export type AmountRow = readonly [label: string, amount: bigint];

/**
 * Lignes de totaux à afficher : `before` précède le total (Total HT, TVA), `after` le suit (taxe incluse d'un document antérieur).
 * Sans TVA : « Total » seul.
 */
export function taxBreakdown(d: DocumentTaxFields): { before: AmountRow[]; totalLabel: string; after: AmountRow[] } {
  if (!d.taxRateBps) return { before: [], totalLabel: 'Total', after: [] };
  const rate = vatRateLabel(d.taxRateBps);
  if (d.pricesIncludeTax) return { before: [], totalLabel: 'Total TTC', after: [[`Dont taxe incluse (${rate})`, d.taxTotal]] };
  return { before: [['Total HT', d.grandTotal - d.taxTotal], [`TVA ${rate}`, d.taxTotal]], totalLabel: 'Total TTC', after: [] };
}

/** Suffixe des prix unitaires d'un document : « HT » quand la TVA s'ajoute, « TTC » pour un document antérieur. */
export const priceBasis = (d: Pick<DocumentTaxFields, 'taxRateBps' | 'pricesIncludeTax'>): '' | ' HT' | ' TTC' =>
  d.pricesIncludeTax ? (d.taxRateBps ? ' TTC' : '') : d.taxRateBps ? ' HT' : '';
