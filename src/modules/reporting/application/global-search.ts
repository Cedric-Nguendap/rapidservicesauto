import 'server-only';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { creditNotes, invoices, receipts } from '@/modules/billing/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { appointments } from '@/modules/garage/infra/schema';
import { inventoryCounts } from '@/modules/inventory/infra/schema';
import { interventions } from '@/modules/interventions/infra/schema';
import { payments, refunds } from '@/modules/payments/infra/schema';
import { goodsReceipts, purchaseOrders } from '@/modules/purchasing/infra/schema';
import { quotes } from '@/modules/quotes/infra/schema';
import { customerRequests } from '@/modules/requests/infra/schema';
import { orders, returnRequests } from '@/modules/sales/infra/schema';
import { getDb } from '@/platform/db/client';
import { can, type Actor } from '@/platform/rbac';

/*
 * Recherche globale par numéro (barre du haut, Ctrl K).
 * - Numéro émis par nous (CMD-, INT-, FAC-, REC-, PAY-, BC-…) : on ouvre directement la fiche qui le porte,
 *   ou la fiche parente pour un document (facture, avoir, reçu, paiement, remboursement, réception).
 * - Numéro de bon de commande d'un client : on rassemble la commande, l'intervention et la facture qui le citent.
 * Toujours selon les droits : ce qu'un rôle ne peut pas ouvrir n'est ni trouvé ni montré.
 */

const same = (column: AnyPgColumn, q: string): SQL => sql`lower(${column}) = lower(${q})`;
const one = async <T>(rows: Promise<T[]>) => (await rows)[0] ?? null;

/** Fiche d'une intervention, si le rôle peut l'ouvrir (un mécanicien : seulement les siennes). */
function canOpenIntervention(actor: Actor, id: string) {
  if (can(actor, 'interventions.manage')) return Promise.resolve(true);
  if (!can(actor, 'interventions.assigned') || !actor.userId) return Promise.resolve(false);
  return getDb().execute(sql`select 1 from intervention_assignments where intervention_id = ${id} and mechanic_user_id = ${actor.userId} limit 1`)
    .then((r) => r.rows.length > 0);
}

/** Fiche qui porte une facture : sa commande ou son intervention, sinon la liste des factures filtrée. */
async function invoiceTarget(actor: Actor, invoice: { number: string; orderId: string | null; interventionId: string | null }) {
  if (invoice.orderId && can(actor, 'orders.read')) return `/admin/commandes/${invoice.orderId}`;
  if (invoice.interventionId && (await canOpenIntervention(actor, invoice.interventionId))) return `/admin/interventions/${invoice.interventionId}`;
  return can(actor, 'invoices.read') ? `/admin/factures?q=${encodeURIComponent(invoice.number)}` : null;
}

/** Fiche d'un paiement : sa commande, ou la fiche de la facture réglée, sinon la liste des paiements. */
async function paymentTarget(actor: Actor, payment: { reference: string; orderId: string | null; invoiceId: string | null }) {
  if (payment.orderId && can(actor, 'orders.read')) return `/admin/commandes/${payment.orderId}`;
  if (payment.invoiceId) {
    const invoice = await one(getDb().select({ number: invoices.number, orderId: invoices.orderId, interventionId: invoices.interventionId }).from(invoices).where(eq(invoices.id, payment.invoiceId)));
    const target = invoice && (await invoiceTarget(actor, invoice));
    if (target) return target;
  }
  return can(actor, 'payments.read') ? `/admin/paiements?q=${encodeURIComponent(payment.reference)}` : null;
}

/**
 * Lien de la fiche portant exactement ce numéro (casse et espaces ignorés), ou null.
 * Les numéros sont uniques par type et leurs préfixes distincts : au plus une fiche correspond.
 */
export async function findByNumber(actor: Actor, raw: string): Promise<string | null> {
  const q = raw.trim();
  if (q.length < 4 || q.length > 40) return null;
  const db = getDb();
  const lookups: (() => Promise<string | null>)[] = [
    async () => can(actor, 'orders.read') ? (await one(db.select({ id: orders.id }).from(orders).where(same(orders.number, q))).then((r) => r && `/admin/commandes/${r.id}`)) : null,
    async () => {
      const r = await one(db.select({ id: interventions.id }).from(interventions).where(same(interventions.number, q)));
      return r && (await canOpenIntervention(actor, r.id)) ? `/admin/interventions/${r.id}` : null;
    },
    async () => can(actor, 'quotes.read') ? (await one(db.select({ id: quotes.id }).from(quotes).where(same(quotes.number, q))).then((r) => r && `/admin/devis/${r.id}`)) : null,
    async () => {
      const r = await one(db.select({ number: invoices.number, orderId: invoices.orderId, interventionId: invoices.interventionId }).from(invoices).where(same(invoices.number, q)));
      return r && can(actor, 'invoices.read', 'orders.read', 'interventions.manage') ? invoiceTarget(actor, r) : null;
    },
    async () => {
      const r = await one(db.select({ number: invoices.number, orderId: invoices.orderId, interventionId: invoices.interventionId }).from(creditNotes)
        .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId)).where(same(creditNotes.number, q)));
      return r && can(actor, 'invoices.read') ? invoiceTarget(actor, r) : null;
    },
    async () => {
      const r = await one(db.select({ reference: payments.reference, orderId: payments.orderId, invoiceId: payments.invoiceId }).from(receipts)
        .innerJoin(payments, eq(payments.id, receipts.paymentId)).where(same(receipts.number, q)));
      return r && can(actor, 'payments.read', 'orders.read', 'invoices.read') ? paymentTarget(actor, r) : null;
    },
    async () => {
      const r = await one(db.select({ reference: payments.reference, orderId: payments.orderId, invoiceId: payments.invoiceId }).from(payments).where(same(payments.reference, q)));
      return r && can(actor, 'payments.read', 'orders.read', 'invoices.read') ? paymentTarget(actor, r) : null;
    },
    async () => {
      const r = await one(db.select({ reference: payments.reference, orderId: payments.orderId, invoiceId: payments.invoiceId }).from(refunds)
        .innerJoin(payments, eq(payments.id, refunds.paymentId)).where(same(refunds.reference, q)));
      return r && can(actor, 'payments.read', 'orders.read') ? paymentTarget(actor, r) : null;
    },
    async () => can(actor, 'purchasing.read', 'purchasing.manage') ? (await one(db.select({ id: purchaseOrders.id }).from(purchaseOrders).where(same(purchaseOrders.number, q))).then((r) => r && `/admin/achats/${r.id}`)) : null,
    async () => can(actor, 'purchasing.read', 'purchasing.manage') ? (await one(db.select({ id: goodsReceipts.purchaseOrderId }).from(goodsReceipts).where(same(goodsReceipts.number, q))).then((r) => r && `/admin/achats/${r.id}`)) : null,
    async () => can(actor, 'orders.read') ? (await one(db.select({ id: returnRequests.id }).from(returnRequests).where(same(returnRequests.number, q))).then((r) => r && `/admin/retours/${r.id}`)) : null,
    async () => can(actor, 'garage.read') ? (await one(db.select({ id: appointments.id }).from(appointments).where(same(appointments.number, q))).then((r) => r && `/admin/rendez-vous/${r.id}`)) : null,
    async () => can(actor, 'requests.manage') ? (await one(db.select({ id: customerRequests.id }).from(customerRequests).where(same(customerRequests.number, q))).then((r) => r && `/admin/demandes/${r.id}`)) : null,
    async () => can(actor, 'stock.read') ? (await one(db.select({ id: inventoryCounts.id }).from(inventoryCounts).where(same(inventoryCounts.number, q))).then((r) => r && `/admin/stock/inventaires/${r.id}`)) : null,
  ];
  for (const lookup of lookups) {
    const href = await lookup();
    if (href) return href;
  }
  return null;
}

export type PurchaseOrderDocKind = 'order' | 'intervention' | 'invoice';
export const PURCHASE_ORDER_DOC_LABELS: Record<PurchaseOrderDocKind, string> = { order: 'Commande', intervention: 'Intervention', invoice: 'Facture' };

export interface PurchaseOrderDoc {
  kind: PurchaseOrderDocKind; id: string; number: string; purchaseOrderNumber: string; customer: string; date: Date; amount: bigint | null;
  /** Lien de la fiche, ou du PDF pour une facture ; null si le rôle ne peut pas l'ouvrir. */
  href: string | null; external: boolean;
}

/**
 * Dossier d'un bon de commande client : tout ce qui cite ce numéro (casse et espaces ignorés), commande,
 * intervention et facture, du plus récent au plus ancien. Seuls les documents que le rôle peut voir.
 */
export async function findByCustomerPurchaseOrder(actor: Actor, raw: string): Promise<PurchaseOrderDoc[]> {
  const q = raw.trim();
  if (q.length < 2 || q.length > 60) return [];
  const db = getDb();
  const docs: PurchaseOrderDoc[] = [];
  const name = sql<string>`coalesce(${customers.companyName}, ${customers.name})`;
  if (can(actor, 'orders.read')) {
    const rows = await db.select({ id: orders.id, number: orders.number, po: orders.purchaseOrderNumber, customer: name, date: orders.placedAt, amount: orders.grandTotal })
      .from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(same(orders.purchaseOrderNumber, q)).orderBy(desc(orders.placedAt)).limit(20);
    docs.push(...rows.map((r) => ({ kind: 'order' as const, id: r.id, number: r.number, purchaseOrderNumber: r.po!, customer: r.customer, date: r.date, amount: r.amount, href: `/admin/commandes/${r.id}`, external: false })));
  }
  if (can(actor, 'interventions.manage', 'interventions.assigned')) {
    const rows = await db.select({ id: interventions.id, number: interventions.number, po: interventions.purchaseOrderNumber, customer: name, date: interventions.checkedInAt })
      .from(interventions).innerJoin(customers, eq(customers.id, interventions.customerId)).where(same(interventions.purchaseOrderNumber, q)).orderBy(desc(interventions.checkedInAt)).limit(20);
    for (const r of rows) {
      if (await canOpenIntervention(actor, r.id)) docs.push({ kind: 'intervention', id: r.id, number: r.number, purchaseOrderNumber: r.po!, customer: r.customer, date: r.date, amount: null, href: `/admin/interventions/${r.id}`, external: false });
    }
  }
  if (can(actor, 'invoices.read')) {
    const rows = await db.select({ id: invoices.id, number: invoices.number, po: invoices.purchaseOrderNumber, customer: name, date: invoices.issuedAt, amount: invoices.grandTotal })
      .from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where(and(same(invoices.purchaseOrderNumber, q))).orderBy(desc(invoices.issuedAt)).limit(20);
    docs.push(...rows.map((r) => ({ kind: 'invoice' as const, id: r.id, number: r.number, purchaseOrderNumber: r.po!, customer: r.customer, date: r.date, amount: r.amount, href: `/api/documents/facture/${r.id}`, external: true })));
  }
  return docs.sort((a, b) => b.date.getTime() - a.date.getTime());
}
