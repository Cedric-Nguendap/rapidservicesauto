/** Lignes de la facture d'atelier (pur) : main-d'œuvre et frais du devis accepté, pièces posées, lignes ajoutées. */
import { lineTotal, quantityHundredths } from '@/modules/quotes/domain/quotes';

export const BILLABLE_TYPES = { labor: 'Main-d’œuvre', part: 'Pièce', fee: 'Frais', discount: 'Remise' } as const;
export type BillableType = keyof typeof BILLABLE_TYPES;
/** Types qu'on peut ajouter à la main au moment de facturer (les pièces viennent de la carte « Pièces »). */
export const EXTRA_TYPES: BillableType[] = ['labor', 'fee', 'discount'];

export interface BillableLine {
  lineType: BillableType;
  description: string;
  sku: string | null;
  /** Quantité décimale (« 1.5 » heure). */
  quantity: string;
  /** Prix unitaire hors taxes, positif ; une remise est soustraite. La TVA s’ajoute au total. */
  unitPrice: bigint;
  /** D'où vient la ligne : devis accepté, pièce posée, saisie au moment de facturer. */
  origin: 'quote' | 'part' | 'extra';
}

export interface InvoiceLine {
  lineType: BillableType;
  description: string;
  sku: string | null;
  quantity: string;
  unitPrice: bigint;
  lineTotal: bigint;
  revenueCategory: 'parts' | 'services';
}

export const MAX_UNIT_PRICE = 100_000_000n;

/** Erreur de saisie d'une ligne ajoutée, ou `null`. */
export function checkExtraLine(line: Pick<BillableLine, 'lineType' | 'description' | 'quantity' | 'unitPrice'>): string | null {
  if (!EXTRA_TYPES.includes(line.lineType)) return 'Type de ligne invalide';
  if (!line.description.trim()) return 'Désignation obligatoire';
  if (line.description.length > 200) return 'Désignation trop longue';
  if (quantityHundredths(line.quantity) === null) return 'Quantité invalide';
  if (line.unitPrice <= 0n || line.unitPrice > MAX_UNIT_PRICE) return 'Prix invalide';
  return null;
}

/** Lignes de facture : montant arrondi au franc, remise négative, catégorie de chiffre d'affaires. */
export function toInvoiceLines(lines: readonly BillableLine[]): InvoiceLine[] {
  return lines.map((l) => ({
    lineType: l.lineType, description: l.description.trim(), sku: l.sku, quantity: l.quantity.replace(',', '.'),
    unitPrice: l.lineType === 'discount' ? -l.unitPrice : l.unitPrice, lineTotal: lineTotal(l), revenueCategory: l.lineType === 'part' ? 'parts' : 'services',
  }));
}

export interface InvoiceTotals { subtotal: bigint; discountTotal: bigint; grandTotal: bigint }

export function invoiceTotals(lines: readonly InvoiceLine[]): InvoiceTotals {
  const subtotal = lines.filter((l) => l.lineTotal > 0n).reduce((s, l) => s + l.lineTotal, 0n);
  const discountTotal = -lines.filter((l) => l.lineTotal < 0n).reduce((s, l) => s + l.lineTotal, 0n);
  return { subtotal, discountTotal, grandTotal: subtotal - discountTotal };
}
