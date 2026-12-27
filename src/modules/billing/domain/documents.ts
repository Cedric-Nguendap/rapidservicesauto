/**
 * Règles des documents comptables (architecture §3.13, A5, B5).
 * Les lignes sont hors taxes ; quand la TVA est activée, elle s'ajoute au total (platform/money/tax).
 * Les documents antérieurs (`pricesIncludeTax`) gardent leurs lignes TTC et une taxe extraite du total.
 */
import { taxedTotal } from '@/platform/money/tax';

/** Taxe incluse dans un montant TTC, arrondie au franc (demi vers le haut). Sans taux : 0. Sert aux avoirs. */
export function taxFromInclusive(total: bigint, rateBps: number | null | undefined): bigint {
  if (!rateBps || total <= 0n) return 0n;
  const rate = BigInt(rateBps);
  const denominator = 10_000n + rate;
  return (total * rate * 2n + denominator) / (denominator * 2n);
}

/** Partie d'une facture qui peut encore faire l'objet d'un avoir. */
export const creditableAmount = (grandTotal: bigint, credited: bigint) => (grandTotal > credited ? grandTotal - credited : 0n);

/** Coordonnées du vendeur figées sur le document. */
export interface SellerSnapshot {
  legalName: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  taxId: string | null;
  tradeRegister: string | null;
}

/** Coordonnées du client figées sur le document. */
export interface BillToSnapshot {
  name: string;
  companyName: string | null;
  taxId: string | null;
  tradeRegister: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
}

export interface ReceiptSnapshot {
  seller: SellerSnapshot;
  payerName: string;
  orderNumber: string | null;
  /** Facture d'atelier réglée par ce paiement. */
  invoiceNumber?: string | null;
  methodLabel: string;
  providerReference: string | null;
  paymentReference: string;
  /**
   * Situation au moment du paiement (montants en texte, JSON) : total dû, déjà réglé avant ce paiement, reste
   * après. Un reste positif fait du reçu un « reçu d'acompte ». Absent sur les reçus émis avant cet ajout.
   */
  balance?: { total: string; paidBefore: string; remaining: string } | null;
}

/** Situation d'un reçu : total, déjà réglé, ce paiement, reste (jamais négatif). */
export function receiptBalance(total: bigint, paidBefore: bigint, amount: bigint): { total: string; paidBefore: string; remaining: string } {
  const remaining = total - paidBefore - amount;
  return { total: total.toString(), paidBefore: paidBefore.toString(), remaining: (remaining > 0n ? remaining : 0n).toString() };
}

export const LINE_TYPES = ['part', 'labor', 'fee', 'discount', 'shipping'] as const;
export type InvoiceLineType = (typeof LINE_TYPES)[number];
export const REVENUE_CATEGORIES = ['parts', 'services', 'shipping', 'other'] as const;
export type RevenueCategory = (typeof REVENUE_CATEGORIES)[number];

export interface InvoiceLineInput {
  lineType: InvoiceLineType;
  description: string;
  sku: string | null;
  quantity: string;
  unitPrice: bigint;
  lineTotal: bigint;
  revenueCategory: RevenueCategory;
}

/** TVA d'un document : taux figé (null = pas de TVA) et mode des prix de ses lignes. */
export interface DocumentTax {
  rateBps: number | null;
  /** Vrai pour un document antérieur dont les lignes étaient saisies TTC. */
  pricesIncludeTax: boolean;
}

/** TVA d'un document à partir de ses lignes : `tax` est la part contenue dans `total`. */
export function invoiceTax(lines: readonly InvoiceLineInput[], tax: DocumentTax) {
  return taxedTotal(lines.reduce((s, l) => s + l.lineTotal, 0n), tax.rateBps, tax.pricesIncludeTax);
}

/** Lignes + TVA doivent égaler le total : une facture incohérente n'est jamais émise. */
export function checkInvoiceTotals(lines: readonly InvoiceLineInput[], grandTotal: bigint, tax: DocumentTax): string | null {
  if (!lines.length) return 'Une facture doit comporter au moins une ligne.';
  const { total } = invoiceTax(lines, tax);
  if (total !== grandTotal) return `Les lignes et la TVA (${total}) ne correspondent pas au total (${grandTotal}).`;
  if (grandTotal < 0n) return 'Le total d’une facture ne peut pas être négatif.';
  return null;
}
