import 'server-only';
import { aliasedTable, and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { listPaymentsForOrder } from '@/modules/payments';
import { getDb } from '@/platform/db/client';
import { requirePermission, type Actor } from '@/platform/rbac';
import { safeEqual } from '@/platform/security/tokens';
import type { DeliveryStatus, OrderStatus } from '../domain/order-status';
import { deliveries, orderItems, orders, orderStatusHistory } from '../infra/schema';
import { orderAccessToken } from './checkout';
import { handoverCode, pickupCode } from './orders';
import { creditInvoiceOf } from './credit';

export const ORDER_TABS = {
  a_traiter: { label: 'À traiter', statuses: ['confirmed'] },
  preparation: { label: 'En préparation', statuses: ['preparing'] },
  retrait: { label: 'Prêtes au retrait', statuses: ['ready_for_pickup'] },
  livraison: { label: 'En livraison', statuses: ['shipped'] },
  paiement: { label: 'Attente paiement', statuses: ['pending_payment'] },
  terminees: { label: 'Terminées', statuses: ['completed'] },
  annulees: { label: 'Annulées', statuses: ['cancelled'] },
  toutes: { label: 'Toutes', statuses: [] },
} as const satisfies Record<string, { label: string; statuses: OrderStatus[] }>;
export type OrderTab = keyof typeof ORDER_TABS;

const digits = (v: string) => v.replace(/\D/g, '');

export async function listOrders(actor: Actor, filter: { tab: OrderTab; q?: string; page?: number }, pageSize = 25) {
  requirePermission(actor, 'orders.read');
  const conditions: (SQL | undefined)[] = [];
  const statuses: readonly OrderStatus[] = ORDER_TABS[filter.tab].statuses;
  if (statuses.length) conditions.push(inArray(orders.status, [...statuses]));
  const q = filter.q?.trim();
  if (q) {
    const phone = digits(q);
    conditions.push(or(ilike(orders.number, `%${q}%`), ilike(orders.contactName, `%${q}%`), ilike(orders.purchaseOrderNumber, `%${q}%`), phone.length >= 6 ? sql`regexp_replace(${orders.contactPhone}, '\\D', '', 'g') like ${`%${phone}%`}` : undefined));
  }
  const where = and(...conditions);
  const page = Math.max(1, filter.page ?? 1);
  const [rows, [total], counts] = await Promise.all([
    getDb().select({
      id: orders.id, number: orders.number, status: orders.status, paymentStatus: orders.paymentStatus, amountPaid: orders.amountPaid, fulfillmentMethod: orders.fulfillmentMethod,
      paymentMethod: orders.paymentMethod, contactName: orders.contactName, contactPhone: orders.contactPhone, grandTotal: orders.grandTotal, placedAt: orders.placedAt,
      purchaseOrderNumber: orders.purchaseOrderNumber,
      items: sql<number>`(select coalesce(sum(i.quantity), 0)::int from order_items i where i.order_id = "orders"."id")`,
    }).from(orders).where(where).orderBy(statuses.length && !statuses.includes('completed') && !statuses.includes('cancelled') ? asc(orders.placedAt) : desc(orders.placedAt))
      .limit(pageSize).offset((page - 1) * pageSize),
    getDb().select({ n: count() }).from(orders).where(where),
    getDb().select({ status: orders.status, n: count() }).from(orders).groupBy(orders.status),
  ]);
  const byStatus = new Map(counts.map((c) => [c.status, c.n]));
  return {
    rows, total: total?.n ?? 0, pageCount: Math.max(1, Math.ceil((total?.n ?? 0) / pageSize)),
    tabCounts: Object.fromEntries(Object.entries(ORDER_TABS).map(([k, t]) => [k, t.statuses.reduce((s, st) => s + (byStatus.get(st) ?? 0), 0)])) as Record<OrderTab, number>,
  };
}

/** Commandes qui attendent une action du personnel (compteur du menu). */
export async function countOrdersToProcess(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(orders).where(eq(orders.status, 'confirmed'));
  return row?.n ?? 0;
}

const changedByUser = aliasedTable(users, 'changed_by_user');

async function loadOrder(where: SQL) {
  const [order] = await getDb().select().from(orders).where(where);
  if (!order) return null;
  const [items, history, delivery, payments] = await Promise.all([
    getDb().select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.createdAt)),
    getDb().select({ id: orderStatusHistory.id, fromStatus: orderStatusHistory.fromStatus, toStatus: orderStatusHistory.toStatus, reason: orderStatusHistory.reason, createdAt: orderStatusHistory.createdAt, actorType: orderStatusHistory.actorType, by: changedByUser.name })
      .from(orderStatusHistory).leftJoin(changedByUser, eq(changedByUser.id, orderStatusHistory.changedBy)).where(eq(orderStatusHistory.orderId, order.id)).orderBy(asc(orderStatusHistory.createdAt)),
    getDb().select({ delivery: deliveries, driver: users.name }).from(deliveries).leftJoin(users, eq(users.id, deliveries.driverUserId)).where(eq(deliveries.orderId, order.id)),
    listPaymentsForOrder(order.id),
  ]);
  return { ...order, items, history, delivery: delivery[0] ? { ...delivery[0].delivery, driver: delivery[0].driver } : null, payments };
}

/** Fiche commande du back-office. Les codes de retrait et de remise n'y figurent jamais : c'est le client qui les donne. */
export async function getOrderForStaff(actor: Actor, id: string) {
  requirePermission(actor, 'orders.read', 'deliveries.assigned');
  const order = await loadOrder(eq(orders.id, id));
  if (!order) return null;
  if (!requirePermissionSoft(actor, 'orders.read') && order.delivery?.driverUserId !== actor.userId) return null;
  return { ...order, credit: await creditInvoiceOf(order) };
}
const requirePermissionSoft = (actor: Actor, permission: 'orders.read') => actor.permissions.has('*') || actor.permissions.has(permission);

/**
 * Commande vue par le client : par son compte, ou par le lien de suivi signé (visiteur).
 * Le code de retrait n'apparaît qu'une fois la commande prête, celui de remise pendant la livraison.
 */
export async function getOrderForCustomer(number: string, access: { customerId: string | null; token: string | null }) {
  const order = await loadOrder(eq(orders.number, number));
  if (!order) return null;
  const owner = !!access.customerId && order.customerId === access.customerId;
  if (!owner && !(access.token && safeEqual(orderAccessToken(order.id), access.token))) return null;
  return {
    ...order,
    token: orderAccessToken(order.id),
    pickupCode: order.status === 'ready_for_pickup' ? pickupCode(order.id) : null,
    handoverCode: order.status === 'shipped' ? handoverCode(order.id) : null,
    history: order.history.map((h) => ({ toStatus: h.toStatus, createdAt: h.createdAt, reason: h.reason })),
    payments: order.payments.map((p) => ({ reference: p.reference, method: p.method, status: p.status, amount: p.amount, completedAt: p.completedAt })),
    credit: await creditInvoiceOf(order),
  };
}

export const listCustomerOrders = (customerId: string) =>
  getDb().select({
    id: orders.id, number: orders.number, status: orders.status, paymentStatus: orders.paymentStatus, amountPaid: orders.amountPaid, fulfillmentMethod: orders.fulfillmentMethod,
    grandTotal: orders.grandTotal, placedAt: orders.placedAt, items: sql<number>`(select coalesce(sum(i.quantity), 0)::int from order_items i where i.order_id = "orders"."id")`,
  }).from(orders).where(eq(orders.customerId, customerId)).orderBy(desc(orders.placedAt));

/** Suivi sans compte : numéro de commande et téléphone (comparé sur les 8 derniers chiffres). */
export async function findOrderForTracking(number: string, phone: string): Promise<{ number: string; token: string } | null> {
  const tail = digits(phone).slice(-8);
  if (tail.length < 8) return null;
  const [order] = await getDb().select({ id: orders.id, number: orders.number, phone: orders.contactPhone }).from(orders).where(eq(orders.number, number.trim().toUpperCase()));
  if (!order || !digits(order.phone).endsWith(tail)) return null;
  return { number: order.number, token: orderAccessToken(order.id) };
}

const DELIVERY_FIELDS = {
  id: deliveries.id, status: deliveries.status, attemptCount: deliveries.attemptCount, failureReason: deliveries.failureReason, departedAt: deliveries.departedAt,
  deliveredAt: deliveries.deliveredAt, driverUserId: deliveries.driverUserId, driver: users.name, orderId: orders.id, number: orders.number, orderStatus: orders.status,
  paymentStatus: orders.paymentStatus, grandTotal: orders.grandTotal, contactName: orders.contactName, contactPhone: orders.contactPhone, address: orders.shippingAddress,
  customerNote: orders.customerNote, placedAt: orders.placedAt,
  /** Reste à encaisser à la remise : rien pour une vente à crédit ou une commande réglée. */
  amountDue: sql<string>`(case when ${orders.paymentStatus} = 'unpaid' and ${orders.paymentMethod} <> 'on_account' then ${orders.grandTotal} - ${orders.amountPaid} else 0 end)::text`.mapWith((v) => BigInt(v ?? 0)),
};

export async function listDeliveries(actor: Actor, filter: { statuses?: DeliveryStatus[] } = {}) {
  requirePermission(actor, 'deliveries.manage');
  return getDb().select(DELIVERY_FIELDS).from(deliveries).innerJoin(orders, eq(orders.id, deliveries.orderId)).leftJoin(users, eq(users.id, deliveries.driverUserId))
    .where(filter.statuses?.length ? inArray(deliveries.status, filter.statuses) : undefined).orderBy(asc(orders.placedAt)).limit(200);
}

/** Tournée du livreur connecté : ses livraisons à faire et celles du jour. */
export async function listMyDeliveries(actor: Actor) {
  requirePermission(actor, 'deliveries.assigned');
  return getDb().select(DELIVERY_FIELDS).from(deliveries).innerJoin(orders, eq(orders.id, deliveries.orderId)).leftJoin(users, eq(users.id, deliveries.driverUserId))
    .where(and(eq(deliveries.driverUserId, actor.userId ?? '00000000-0000-0000-0000-000000000000'),
      or(inArray(deliveries.status, ['assigned', 'in_transit']), sql`${deliveries.updatedAt} > now() - interval '1 day'`)))
    .orderBy(asc(orders.placedAt));
}
