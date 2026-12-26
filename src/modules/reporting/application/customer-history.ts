import 'server-only';
import { desc, eq, sql } from 'drizzle-orm';
import { dayOf, isOverdue } from '@/modules/billing';
import { invoiceFollowups, invoices } from '@/modules/billing/infra/schema';
import { customerVehicles } from '@/modules/customers/infra/schema';
import { interventions } from '@/modules/interventions/infra/schema';
import type { Phase } from '@/modules/interventions';
import { orders } from '@/modules/sales/infra/schema';
import type { OrderStatus } from '@/modules/sales';
import { getDb } from '@/platform/db/client';
import { can, requirePermission, type Actor } from '@/platform/rbac';
import { interventionState, orderDue, settlement, type SettlementState } from '../domain/customer-history';

/*
 * Historique d'un client sur la fiche client : interventions, commandes et factures, avec ce qui est réglé et ce
 * qui reste dû. Chaque liste n'est fournie qu'aux rôles qui peuvent la voir ; les montants, à ceux qui voient
 * les factures.
 */

/** Nombre maximal de lignes par liste (les plus récentes) ; la synthèse porte toujours sur tout l'historique. */
export const HISTORY_LIMIT = 100;

const credited = sql`(select coalesce(sum(c.amount), 0) from credit_notes c where c.invoice_id = ${invoices.id})`;
const paidSql = sql`(select coalesce(sum(p.amount), 0) from payments p where p.invoice_id = ${invoices.id} and p.status = 'completed')`;
const big = (expr: ReturnType<typeof sql>) => sql<string>`(${expr})::text`.mapWith((v) => BigInt(v ?? 0));
const netSql = big(sql`greatest(${invoices.grandTotal} - ${credited}, 0)`);
const invoicePaidSql = big(paidSql);
const invoiceDue = big(sql`greatest(${invoices.grandTotal} - ${credited} - ${paidSql}, 0)`);

export interface HistoryInvoice {
  id: string; number: string; issuedAt: Date; total: bigint; paid: bigint; due: bigint; dueDate: string | null; overdue: boolean;
  interventionId: string | null; orderId: string | null; state: SettlementState;
}
export interface HistoryIntervention {
  id: string; number: string; phase: Phase; checkedInAt: Date; vehicle: string | null; purchaseOrderNumber: string | null;
  invoice: { number: string; total: bigint; due: bigint } | null; state: SettlementState;
}
export interface HistoryOrder {
  id: string; number: string; status: OrderStatus; placedAt: Date; total: bigint; due: bigint; invoiceNumber: string | null; state: SettlementState;
}
export interface CustomerHistory {
  /** Montants : null pour qui ne voit pas les factures. */
  summary: { invoiced: bigint; paid: bigint; due: bigint; overdue: bigint; visits: number; orders: number; lastVisit: Date | null };
  money: boolean;
  interventions: HistoryIntervention[] | null;
  orders: HistoryOrder[] | null;
  invoices: HistoryInvoice[] | null;
}

export async function customerHistory(actor: Actor, customerId: string): Promise<CustomerHistory> {
  requirePermission(actor, 'customers.read');
  const db = getDb();
  const money = can(actor, 'invoices.read');
  const seesInterventions = can(actor, 'interventions.manage') || can(actor, 'garage.read');
  const seesOrders = can(actor, 'orders.read');
  const today = dayOf(new Date());

  const invoiceRows = await db
    .select({
      id: invoices.id, number: invoices.number, issuedAt: invoices.issuedAt, total: netSql, paid: invoicePaidSql, due: invoiceDue,
      dueDate: invoiceFollowups.dueDate, interventionId: invoices.interventionId, orderId: invoices.orderId,
    })
    .from(invoices)
    .leftJoin(invoiceFollowups, eq(invoiceFollowups.invoiceId, invoices.id))
    .where(eq(invoices.customerId, customerId))
    .orderBy(desc(invoices.issuedAt));
  const allInvoices: HistoryInvoice[] = invoiceRows.map((r) => ({
    ...r, overdue: isOverdue(r.due, r.dueDate, today), state: settlement({ cancelled: false, due: r.due }),
  }));
  const byIntervention = new Map(allInvoices.filter((i) => i.interventionId).map((i) => [i.interventionId!, i]));
  const byOrder = new Map(allInvoices.filter((i) => i.orderId).map((i) => [i.orderId!, i]));

  const interventionRows = await db
    .select({
      id: interventions.id, number: interventions.number, phase: interventions.phase, checkedInAt: interventions.checkedInAt,
      plate: customerVehicles.registrationPlate, vehicleText: interventions.vehicleText, purchaseOrderNumber: interventions.purchaseOrderNumber,
    })
    .from(interventions)
    .leftJoin(customerVehicles, eq(customerVehicles.id, interventions.customerVehicleId))
    .where(eq(interventions.customerId, customerId))
    .orderBy(desc(interventions.checkedInAt));
  const allInterventions: HistoryIntervention[] = interventionRows.map((r) => {
    const invoice = byIntervention.get(r.id);
    return {
      id: r.id, number: r.number, phase: r.phase, checkedInAt: r.checkedInAt, purchaseOrderNumber: r.purchaseOrderNumber,
      vehicle: [r.plate, r.vehicleText].filter(Boolean).join(' · ') || null,
      invoice: invoice ? { number: invoice.number, total: invoice.total, due: invoice.due } : null,
      state: interventionState({ cancelled: r.phase === 'cancelled', invoiceDue: invoice ? invoice.due : null }),
    };
  });

  const orderRows = await db
    .select({ id: orders.id, number: orders.number, status: orders.status, placedAt: orders.placedAt, grandTotal: orders.grandTotal, amountPaid: orders.amountPaid, paymentStatus: orders.paymentStatus })
    .from(orders)
    .where(eq(orders.customerId, customerId))
    .orderBy(desc(orders.placedAt));
  const allOrders: HistoryOrder[] = orderRows.map((r) => {
    const invoice = byOrder.get(r.id);
    const cancelled = r.status === 'cancelled';
    const due = cancelled ? 0n : invoice ? invoice.due : orderDue(r);
    return { id: r.id, number: r.number, status: r.status, placedAt: r.placedAt, total: invoice?.total ?? r.grandTotal, due, invoiceNumber: invoice?.number ?? null, state: settlement({ cancelled, due }) };
  });

  const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);
  const visits = allInterventions.filter((i) => i.state !== 'cancelled');
  const hide = (value: bigint) => (money ? value : 0n);
  const amounts = <T extends { total: bigint; due: bigint }>(row: T): T => (money ? row : { ...row, total: 0n, due: 0n });
  return {
    money,
    summary: {
      invoiced: hide(sum(allInvoices.map((i) => i.total))),
      paid: hide(sum(allInvoices.map((i) => i.paid))),
      due: hide(sum(allInvoices.map((i) => i.due))),
      overdue: hide(sum(allInvoices.filter((i) => i.overdue).map((i) => i.due))),
      visits: visits.length,
      orders: allOrders.filter((o) => o.state !== 'cancelled').length,
      lastVisit: visits[0]?.checkedInAt ?? null,
    },
    interventions: seesInterventions
      ? allInterventions.slice(0, HISTORY_LIMIT).map((i) => (money || !i.invoice ? i : { ...i, invoice: { ...i.invoice, total: 0n, due: 0n } }))
      : null,
    orders: seesOrders ? allOrders.slice(0, HISTORY_LIMIT).map(amounts) : null,
    invoices: money ? allInvoices.slice(0, HISTORY_LIMIT) : null,
  };
}
