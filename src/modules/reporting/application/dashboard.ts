import 'server-only';
import { and, count, desc, eq, gte, inArray, isNotNull, lt, ne, sql, sum } from 'drizzle-orm';
import { categories, products } from '@/modules/catalog/infra/schema';
import { listStock } from '@/modules/inventory';
import { countOpenRequests } from '@/modules/requests';
import { countPendingAppointments } from '@/modules/garage';
import { countQuotesToHandle } from '@/modules/quotes';
import { countOpenInterventions } from '@/modules/interventions';
import { countReturnsToHandle } from '@/modules/sales';
import { countPendingReviews } from '@/modules/engagement';
import { payments, refunds } from '@/modules/payments/infra/schema';
import { deliveries, orderItems, orders } from '@/modules/sales/infra/schema';
import { getDb } from '@/platform/db/client';
import { requirePermission, can, type Actor } from '@/platform/rbac';
import { changePercent, lastWeekStarts, periodRange, type Period } from '../domain/period';

/*
 * Tableau de bord de direction : lecture seule, calculé à la demande.
 * Chiffre d'affaires = encaissements réussis moins remboursements effectués (base encaissement),
 * pour qu'il corresponde toujours aux écrans Paiements et au rapprochement.
 */

const toBig = (v: string | null) => BigInt(v ?? 0);

async function cashIn(from: Date, to: Date): Promise<bigint> {
  const db = getDb();
  const [[paid], [refunded]] = await Promise.all([
    db.select({ v: sum(payments.amount) }).from(payments).where(and(eq(payments.status, 'completed'), gte(payments.completedAt, from), lt(payments.completedAt, to))),
    db.select({ v: sum(refunds.amount) }).from(refunds).where(and(eq(refunds.status, 'completed'), gte(refunds.completedAt, from), lt(refunds.completedAt, to))),
  ]);
  return toBig(paid?.v ?? null) - toBig(refunded?.v ?? null);
}

/** Encaissements nets par semaine (lundi local), 12 semaines, semaines vides incluses. */
async function weeklySales(now: Date) {
  const weeks = lastWeekStarts(now, 12);
  const from = new Date(`${weeks[0]}T00:00:00+01:00`);
  const week = (column: typeof payments.completedAt | typeof refunds.completedAt) => sql<string>`to_char(date_trunc('week', ${column} at time zone 'Africa/Libreville'), 'YYYY-MM-DD')`;
  const db = getDb();
  const [paid, refunded] = await Promise.all([
    db.select({ week: week(payments.completedAt), v: sum(payments.amount) }).from(payments)
      .where(and(eq(payments.status, 'completed'), gte(payments.completedAt, from))).groupBy(sql`1`),
    db.select({ week: week(refunds.completedAt), v: sum(refunds.amount) }).from(refunds)
      .where(and(eq(refunds.status, 'completed'), gte(refunds.completedAt, from))).groupBy(sql`1`),
  ]);
  const totals = new Map(weeks.map((w) => [w, 0n]));
  for (const r of paid) if (totals.has(r.week)) totals.set(r.week, totals.get(r.week)! + toBig(r.v));
  for (const r of refunded) if (totals.has(r.week)) totals.set(r.week, totals.get(r.week)! - toBig(r.v));
  return weeks.map((w) => ({ weekStart: w, amount: totals.get(w)! }));
}

/** Ventes payées de la période par famille (catégorie de premier niveau), les 5 premières puis « Autres ». */
async function salesByCategory(from: Date, to: Date) {
  const rows = await getDb()
    .select({ rootId: sql<string>`${categories.path}[1]`, v: sum(orderItems.lineTotal) })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(products, eq(products.id, orderItems.productId))
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, from), lt(orders.paidAt, to), ne(orders.status, 'cancelled')))
    .groupBy(sql`1`);
  const names = rows.length
    ? new Map((await getDb().select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, rows.map((r) => r.rootId)))).map((c) => [c.id, c.name]))
    : new Map<string, string>();
  const sorted = rows.map((r) => ({ name: names.get(r.rootId) ?? 'Sans catégorie', amount: toBig(r.v) })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
  const total = sorted.reduce((s, r) => s + r.amount, 0n);
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((s, r) => s + r.amount, 0n);
  if (rest > 0n) top.push({ name: 'Autres', amount: rest });
  return { total, rows: top.map((r) => ({ ...r, share: total > 0n ? Number((r.amount * 1000n) / total) / 10 : 0 })) };
}

async function ordersByStatus() {
  const db = getDb();
  const [byStatus, [toCollect]] = await Promise.all([
    db.select({ status: orders.status, paid: sql<boolean>`${orders.paymentStatus} = 'paid'`, n: count() }).from(orders)
      .where(inArray(orders.status, ['pending_payment', 'confirmed', 'preparing', 'ready_for_pickup', 'shipped'])).groupBy(orders.status, sql`2`),
    db.select({ n: count() }).from(orders).where(and(eq(orders.paymentStatus, 'unpaid'), inArray(orders.status, ['confirmed', 'preparing', 'ready_for_pickup', 'shipped']), ne(orders.paymentMethod, 'mobile_money_online'))),
  ]);
  const n = (status: string, paid?: boolean) => byStatus.filter((r) => r.status === status && (paid === undefined || r.paid === paid)).reduce((s, r) => s + r.n, 0);
  return {
    pendingPayment: n('pending_payment'),
    confirmedPaid: n('confirmed', true),
    confirmedUnpaid: n('confirmed', false),
    preparing: n('preparing'),
    ready: n('ready_for_pickup'),
    shipped: n('shipped'),
    toCollect: toCollect?.n ?? 0,
  };
}

async function pendingPayments(now: Date) {
  const [row] = await getDb()
    .select({ n: count(), stale: sql<number>`count(*) filter (where ${payments.createdAt} < ${new Date(now.getTime() - 15 * 60_000)})::int` })
    .from(payments).where(inArray(payments.status, ['initiated', 'submitted', 'pending']));
  return { count: row?.n ?? 0, stale: row?.stale ?? 0 };
}

const latestPayments = () =>
  getDb()
    .select({ id: payments.id, reference: payments.reference, orderId: payments.orderId, orderNumber: orders.number, method: payments.method, amount: payments.amount, status: payments.status, at: sql<Date>`coalesce(${payments.completedAt}, ${payments.createdAt})`.mapWith((v) => new Date(v)) })
    .from(payments).leftJoin(orders, eq(orders.id, payments.orderId))
    .orderBy(desc(payments.createdAt)).limit(5);

export async function getDashboard(actor: Actor, period: Period, now = new Date()) {
  requirePermission(actor, 'dashboard.read');
  const range = periodRange(period, now);
  const finance = can(actor, 'reports.finance', 'payments.read');
  const [revenue, previous, weeks, byCategory, statuses, pending, stock, latest, [orderCount]] = await Promise.all([
    finance ? cashIn(range.from, range.to) : null,
    finance ? cashIn(range.prevFrom, range.prevTo) : null,
    finance ? weeklySales(now) : null,
    finance ? salesByCategory(range.from, range.to) : null,
    can(actor, 'orders.read') ? ordersByStatus() : null,
    can(actor, 'payments.read') ? pendingPayments(now) : null,
    can(actor, 'stock.read') ? listStock(actor, { filter: 'low', pageSize: 5 }) : null,
    can(actor, 'payments.read') ? latestPayments() : null,
    getDb().select({ n: count(), v: sum(orders.grandTotal) }).from(orders).where(and(gte(orders.placedAt, range.from), lt(orders.placedAt, range.to), ne(orders.status, 'cancelled'))),
  ]);
  return {
    revenue: revenue === null ? null : { amount: revenue, change: changePercent(revenue, previous ?? 0n) },
    orders: { count: orderCount?.n ?? 0, average: orderCount?.n ? toBig(orderCount.v) / BigInt(orderCount.n) : 0n },
    weeks, byCategory, statuses, pending,
    stock: stock && { rows: stock.rows, total: stock.total },
    latest,
  };
}

export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;

/** Pastilles du menu : seulement ce que la personne a le droit de traiter, jamais ce qu'elle peut juste consulter. */
export async function getNavCounters(actor: Actor): Promise<Partial<Record<'orders' | 'stock' | 'requests' | 'deliveries' | 'myDeliveries' | 'appointments' | 'quotes' | 'interventions' | 'returns' | 'reviews', number>>> {
  const db = getDb();
  const entries = await Promise.all([
    can(actor, 'orders.manage') ? db.select({ n: count() }).from(orders).where(eq(orders.status, 'confirmed')).then((r) => ['orders', r[0]?.n ?? 0] as const) : null,
    can(actor, 'stock.manage') ? listStock(actor, { filter: 'low', pageSize: 1 }).then((r) => ['stock', r.total] as const) : null,
    can(actor, 'requests.manage') ? countOpenRequests().then((n) => ['requests', n] as const) : null,
    can(actor, 'garage.manage') ? countPendingAppointments().then((n) => ['appointments', n] as const) : null,
    can(actor, 'quotes.manage') ? countQuotesToHandle().then((n) => ['quotes', n] as const) : null,
    can(actor, 'orders.manage') ? countReturnsToHandle().then((n) => ['returns', n] as const) : null,
    can(actor, 'content.manage') ? countPendingReviews().then((n) => ['reviews', n] as const) : null,
    can(actor, 'interventions.manage', 'interventions.assigned') ? countOpenInterventions(actor).then((n) => ['interventions', n] as const) : null,
    actor.userId && can(actor, 'deliveries.assigned')
      ? db.select({ n: count() }).from(deliveries)
        .where(and(eq(deliveries.driverUserId, actor.userId), inArray(deliveries.status, ['assigned', 'in_transit']))).then((r) => ['myDeliveries', r[0]?.n ?? 0] as const)
      : null,
    can(actor, 'deliveries.manage')
      ? db.select({ n: count() }).from(deliveries).innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(and(eq(deliveries.status, 'pending'), inArray(orders.status, ['confirmed', 'preparing']))).then((r) => ['deliveries', r[0]?.n ?? 0] as const)
      : null,
  ]);
  return Object.fromEntries(entries.filter((e) => e !== null));
}
