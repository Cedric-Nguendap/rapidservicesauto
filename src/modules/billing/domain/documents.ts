/**
 * Règles des documents comptables (architecture §3.13, A5, B5).
 * Les prix sont TTC : la taxe est extraite du total, jamais ajoutée.
 */

/** Taxe incluse dans un montant TTC, arrondie au franc (demi vers le haut). Sans taux : 0. */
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

/** La somme des lignes doit égaler le total : une facture incohérente n'est jamais émise. */
export function checkInvoiceTotals(lines: readonly InvoiceLineInput[], grandTotal: bigint): string | null {
  if (!lines.length) return 'Une facture doit comporter au moins une ligne.';
  const total = lines.reduce((s, l) => s + l.lineTotal, 0n);
  if (total !== grandTotal) return `Les lignes (${total}) ne correspondent pas au total (${grandTotal}).`;
  if (grandTotal < 0n) return 'Le total d’une facture ne peut pas être négatif.';
  return null;
}
