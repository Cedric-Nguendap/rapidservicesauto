import 'server-only';
import { and, asc, eq, gte, lt, sql, sum, count } from 'drizzle-orm';
import { creditNotes, invoices } from '@/modules/billing/infra/schema';
import { categories, products } from '@/modules/catalog/infra/schema';
import { payments, refunds } from '@/modules/payments/infra/schema';
import { orderItems, orders } from '@/modules/sales/infra/schema';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, type Actor } from '@/platform/rbac';
import { writeSpreadsheet } from '@/platform/spreadsheet';

/*
 * Rapports financiers et exports (lecture seule). Toutes les dates sont exportées à l'heure de Libreville.
 */

const MAX_DAYS = 366;
const local = (d: Date | null) => (d ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Libreville' }).format(d) : '');

const ORDER_STATUS = { pending_payment: 'En attente de paiement', confirmed: 'Confirmée', preparing: 'En préparation', ready_for_pickup: 'Prête au retrait', shipped: 'En livraison', completed: 'Terminée', cancelled: 'Annulée' } as const;
const PAY_STATUS = { unpaid: 'Non payée', pending: 'Paiement en cours', paid: 'Payée', partially_refunded: 'Partiellement remboursée', refunded: 'Remboursée' } as const;
const METHOD = { mobile_money_online: 'Mobile Money', cash_counter: 'Espèces / garage', cash_on_delivery: 'À la livraison', card_terminal: 'Carte (TPE)', bank_transfer: 'Virement', other: 'Autre', on_account: 'Sur compte (crédit)' } as const;
const PAYMENT_STATUS = { initiated: 'Initié', submitted: 'Envoyé', pending: 'En attente', completed: 'Réussi', failed: 'Échoué', expired: 'Expiré', cancelled: 'Annulé' } as const;
const REFUND_STATUS = { requested: 'Demandé', submitted: 'Envoyé', completed: 'Effectué', failed: 'Échoué', rejected: 'Refusé' } as const;

export interface ReportRange { from: Date; to: Date }

function checkRange({ from, to }: ReportRange) {
  if (!(from < to)) throw new AppError('VALIDATION_FAILED', 'La date de fin doit suivre la date de début.');
  if (to.getTime() - from.getTime() > MAX_DAYS * 86_400_000) throw new AppError('VALIDATION_FAILED', `Période limitée à ${MAX_DAYS} jours par export.`);
}

/** Synthèse de la période : encaissements par moyen, remboursements, commandes, ventes par nature. */
export async function getFinanceSummary(actor: Actor, range: ReportRange) {
  requirePermission(actor, 'reports.finance');
  checkRange(range);
  const { from, to } = range;
  const db = getDb();
  const [byMethod, [refunded], [orderStats], byNature] = await Promise.all([
    db.select({ method: payments.method, n: count(), v: sum(payments.amount) }).from(payments)
      .where(and(eq(payments.status, 'completed'), gte(payments.completedAt, from), lt(payments.completedAt, to))).groupBy(payments.method),
    db.select({ n: count(), v: sum(refunds.amount) }).from(refunds).where(and(eq(refunds.status, 'completed'), gte(refunds.completedAt, from), lt(refunds.completedAt, to))),
    db.select({ n: count(), v: sum(orders.grandTotal), cancelled: sql<number>`count(*) filter (where ${orders.status} = 'cancelled')::int` }).from(orders)
      .where(and(gte(orders.placedAt, from), lt(orders.placedAt, to))),
    db.select({ parts: sum(sql`${orders.subtotal} - ${orders.discountTotal}`), shipping: sum(orders.shippingTotal) }).from(orders)
      .where(and(gte(orders.paidAt, from), lt(orders.paidAt, to), sql`${orders.status} <> 'cancelled'`)),
  ]);
  const big = (v: string | null | undefined) => BigInt(v ?? 0);
  const collected = byMethod.reduce((s, m) => s + big(m.v), 0n);
  return {
    byMethod: byMethod.map((m) => ({ method: m.method, label: METHOD[m.method], count: m.n, amount: big(m.v) })).sort((a, b) => (b.amount > a.amount ? 1 : -1)),
    collected,
    refunded: { count: refunded?.n ?? 0, amount: big(refunded?.v) },
    net: collected - big(refunded?.v),
    orders: { count: orderStats?.n ?? 0, amount: big(orderStats?.v), cancelled: orderStats?.cancelled ?? 0 },
    nature: { parts: big(byNature[0]?.parts as string | null), shipping: big(byNature[0]?.shipping) },
  };
}

export const REPORTS = {
  commandes: { label: 'Commandes', description: 'Une ligne par commande passée sur la période : client, mode, montants, statuts.' },
  lignes: { label: 'Articles vendus', description: 'Une ligne par article commandé (hors annulations) : SKU, famille, quantités, montants.' },
  paiements: { label: 'Paiements', description: 'Toutes les tentatives de paiement créées sur la période, réussies ou non.' },
  remboursements: { label: 'Remboursements', description: 'Remboursements demandés sur la période et leur état.' },
  factures: { label: 'Factures et avoirs', description: 'Factures émises sur la période, avec taxe incluse et avoirs imputés.' },
} as const;
export type ReportCode = keyof typeof REPORTS;
export const isReportCode = (v: string): v is ReportCode => Object.hasOwn(REPORTS, v);

/** Fichier Excel ou CSV d'un rapport sur la période. */
export async function exportReport(actor: Actor, code: ReportCode, range: ReportRange, format: 'xlsx' | 'csv'): Promise<Buffer> {
  requirePermission(actor, 'reports.finance');
  checkRange(range);
  const { from, to } = range;
  const db = getDb();

  if (code === 'commandes') {
    const rows = await db.select().from(orders).where(and(gte(orders.placedAt, from), lt(orders.placedAt, to))).orderBy(asc(orders.placedAt));
    return writeSpreadsheet('Commandes', [
      { header: 'Numéro', value: (r) => r.number }, { header: 'Date', value: (r) => local(r.placedAt) }, { header: 'Origine', value: (r) => (r.source === 'web' ? 'Boutique' : 'Back-office') },
      { header: 'Client', width: 28, value: (r) => r.contactName }, { header: 'Téléphone', value: (r) => r.contactPhone },
      { header: 'Mode', value: (r) => (r.fulfillmentMethod === 'pickup' ? 'Retrait' : 'Livraison') }, { header: 'Moyen de paiement', value: (r) => METHOD[r.paymentMethod] },
      { header: 'Statut', value: (r) => ORDER_STATUS[r.status] }, { header: 'Paiement', value: (r) => PAY_STATUS[r.paymentStatus] },
      { header: 'Sous-total', value: (r) => r.subtotal }, { header: 'Remise', value: (r) => r.discountTotal }, { header: 'Code promo', value: (r) => r.couponCode },
      { header: 'Livraison', value: (r) => r.shippingTotal }, { header: 'TVA', value: (r) => r.taxIncluded }, { header: 'Total', value: (r) => r.grandTotal },
      { header: 'Payé', value: (r) => r.amountPaid }, { header: 'Remboursé', value: (r) => r.amountRefunded },
    ], rows, format);
  }

  if (code === 'lignes') {
    const rows = await db.select({
      number: orders.number, placedAt: orders.placedAt, status: orders.status, sku: orderItems.sku, name: orderItems.productName, label: orderItems.variantLabel,
      family: sql<string>`(select c.name from categories c where c.id = ${categories.path}[1])`, quantity: orderItems.quantity, unitPrice: orderItems.unitPrice,
      listPrice: orderItems.listPrice, lineTotal: orderItems.lineTotal,
    }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).innerJoin(products, eq(products.id, orderItems.productId))
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .where(and(gte(orders.placedAt, from), lt(orders.placedAt, to), sql`${orders.status} <> 'cancelled'`)).orderBy(asc(orders.placedAt));
    return writeSpreadsheet('Articles vendus', [
      { header: 'Commande', value: (r) => r.number }, { header: 'Date', value: (r) => local(r.placedAt) }, { header: 'Statut', value: (r) => ORDER_STATUS[r.status] },
      { header: 'SKU', value: (r) => r.sku }, { header: 'Article', width: 36, value: (r) => (r.label ? `${r.name} — ${r.label}` : r.name) }, { header: 'Famille', value: (r) => r.family },
      { header: 'Quantité', value: (r) => r.quantity }, { header: 'Prix catalogue', value: (r) => r.listPrice }, { header: 'Prix unitaire', value: (r) => r.unitPrice }, { header: 'Total', value: (r) => r.lineTotal },
    ], rows, format);
  }

  if (code === 'paiements') {
    const rows = await db.select({ p: payments, number: orders.number }).from(payments).leftJoin(orders, eq(orders.id, payments.orderId))
      .where(and(gte(payments.createdAt, from), lt(payments.createdAt, to))).orderBy(asc(payments.createdAt));
    return writeSpreadsheet('Paiements', [
      { header: 'Référence', value: (r) => r.p.reference }, { header: 'Créé le', value: (r) => local(r.p.createdAt) }, { header: 'Réussi le', value: (r) => local(r.p.completedAt) },
      { header: 'Commande', value: (r) => r.number }, { header: 'Moyen', value: (r) => METHOD[r.p.method] }, { header: 'Opérateur', value: (r) => r.p.providerChannel },
      { header: 'Montant', value: (r) => r.p.amount }, { header: 'Statut', value: (r) => PAYMENT_STATUS[r.p.status] }, { header: 'Motif d’échec', value: (r) => r.p.failureCode },
      { header: 'Référence opérateur', width: 38, value: (r) => r.p.providerTransactionId },
    ], rows, format);
  }

  if (code === 'remboursements') {
    const rows = await db.select({ r: refunds, number: orders.number, payment: payments.reference, method: payments.method }).from(refunds)
      .innerJoin(payments, eq(payments.id, refunds.paymentId)).leftJoin(orders, eq(orders.id, payments.orderId))
      .where(and(gte(refunds.createdAt, from), lt(refunds.createdAt, to))).orderBy(asc(refunds.createdAt));
    return writeSpreadsheet('Remboursements', [
      { header: 'Référence', value: (x) => x.r.reference }, { header: 'Demandé le', value: (x) => local(x.r.createdAt) }, { header: 'Effectué le', value: (x) => local(x.r.completedAt) },
      { header: 'Commande', value: (x) => x.number }, { header: 'Paiement', value: (x) => x.payment }, { header: 'Moyen', value: (x) => METHOD[x.method] },
      { header: 'Montant', value: (x) => x.r.amount }, { header: 'Statut', value: (x) => REFUND_STATUS[x.r.status] }, { header: 'Motif', width: 36, value: (x) => x.r.reason },
    ], rows, format);
  }

  requirePermission(actor, 'invoices.read');
  const rows = await db.select({
    i: invoices, credited: sql<string>`(select coalesce(sum(c.amount), 0) from ${creditNotes} c where c.invoice_id = "invoices"."id")`,
    notes: sql<string | null>`(select string_agg(c.number, ', ' order by c.issued_at) from ${creditNotes} c where c.invoice_id = "invoices"."id")`,
  }).from(invoices).where(and(gte(invoices.issuedAt, from), lt(invoices.issuedAt, to))).orderBy(asc(invoices.issuedAt));
  return writeSpreadsheet('Factures', [
    { header: 'Numéro', value: (r) => r.i.number }, { header: 'Émise le', value: (r) => local(r.i.issuedAt) }, { header: 'Référence', value: (r) => r.i.reference },
    { header: 'Client', width: 28, value: (r) => r.i.billTo.companyName ?? r.i.billTo.name }, { header: 'NIF client', value: (r) => r.i.billTo.taxId },
    { header: 'Taux TVA (%)', value: (r) => (r.i.taxRateBps ? r.i.taxRateBps / 100 : null) }, { header: 'TVA', value: (r) => r.i.taxTotal }, { header: 'Total', value: (r) => r.i.grandTotal },
    { header: 'Avoirs', value: (r) => BigInt(r.credited) }, { header: 'Numéros des avoirs', value: (r) => r.notes },
  ], rows, format);
}
