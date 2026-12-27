import 'server-only';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { checkCollectAmount, collectInvoicePaymentIn, issueReceipt, type CollectResult } from '@/modules/billing';
import { earnOrderPoints } from '@/modules/engagement';
import { getUserPermissions } from '@/modules/identity';
import { consumeReservations, releaseReservations, reserveStock } from '@/modules/inventory';
import { stockReservations } from '@/modules/inventory/infra/schema';
import { invoices } from '@/modules/billing/infra/schema';
import { notify, type EventCode } from '@/modules/notifications';
import { recordManualPayment, type CounterMethod, type ManualMethod } from '@/modules/payments';
import { releaseCoupon } from '@/modules/pricing';
import { alertPerson, raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { logger } from '@/platform/logger';
import { can, requirePermission, systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { deriveCode } from '@/platform/security/derive';
import { safeEqual } from '@/platform/security/tokens';
import { getSetting } from '@/platform/settings';
import { customerCanCancel, PAYMENT_METHOD_LABELS, transitionError, type DeliveryStatus, type OrderStatus } from '../domain/order-status';
import { deliveries, deliveryStatusHistory, orderItems, orders, orderStatusHistory } from '../infra/schema';
import { formatAmount, orderAccessToken, orderUrl } from './checkout';
import { invoiceCreditOrder, syncOrderWithInvoice } from './credit';

type Order = typeof orders.$inferSelect;
type Delivery = typeof deliveries.$inferSelect;

export const pickupCode = (orderId: string) => deriveCode('pickup', orderId);
export const handoverCode = (orderId: string) => deriveCode('handover', orderId);

export async function lockOrder(tx: Transaction, id: string): Promise<Order> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
  if (!order) throw new AppError('NOT_FOUND', 'Commande introuvable.');
  return order;
}

async function lockDelivery(tx: Transaction, orderId: string): Promise<Delivery> {
  const [delivery] = await tx.select().from(deliveries).where(eq(deliveries.orderId, orderId)).for('update');
  if (!delivery) throw new AppError('PRECONDITION_FAILED', 'Cette commande n’est pas à livrer.');
  return delivery;
}

const STATUS_EVENTS: Partial<Record<OrderStatus, EventCode>> = {
  preparing: 'order.preparing', ready_for_pickup: 'order.ready', shipped: 'order.shipped', completed: 'order.completed', cancelled: 'order.cancelled',
};

/** Seul chemin pour changer le statut : contrôle, historique, audit et notification dans la même transaction. */
export async function transition(tx: Transaction, order: Order, to: OrderStatus, actor: Actor, reason?: string, options: { notify?: boolean } = {}): Promise<void> {
  const error = transitionError(order.status, to, { method: order.fulfillmentMethod, paymentStatus: order.paymentStatus, paymentMethod: order.paymentMethod });
  if (error) throw new AppError('PRECONDITION_FAILED', error);
  const now = new Date();
  await tx.update(orders).set({
    status: to, version: sql`${orders.version} + 1`,
    ...(to === 'completed' ? { completedAt: now } : {}), ...(to === 'cancelled' ? { cancelledAt: now, cancelReason: reason ?? null } : {}),
  }).where(eq(orders.id, order.id));
  const [history] = await tx.insert(orderStatusHistory).values({
    orderId: order.id, fromStatus: order.status, toStatus: to, actorType: actor.type === 'user' ? 'user' : actor.job ? 'job' : actor.type, changedBy: actor.userId, reason,
  }).returning({ id: orderStatusHistory.id });
  await recordAudit(tx, { actor: toAuditActor(actor), action: 'order.status_changed', entityType: 'order', entityId: order.id, before: { status: order.status }, after: { status: to }, reason });
  const event = options.notify === false ? undefined : STATUS_EVENTS[to];
  if (event) {
    const code = to === 'ready_for_pickup' ? pickupCode(order.id) : to === 'shipped' ? handoverCode(order.id) : '';
    await notify(tx, {
      event, to: { email: order.contactEmail, phone: order.contactPhone, customerId: order.customerId }, dedupeKey: `order-status:${history!.id}`,
      data: { name: order.contactName, number: order.number, url: orderUrl(order.number, order.id), code, reason: reason ?? '' },
    });
  }
  order.status = to;
}

async function setDeliveryStatus(tx: Transaction, delivery: Delivery, to: DeliveryStatus, actor: Actor, patch: Partial<Delivery> = {}, note?: string) {
  await tx.update(deliveries).set({ ...patch, status: to }).where(eq(deliveries.id, delivery.id));
  await tx.insert(deliveryStatusHistory).values({ deliveryId: delivery.id, fromStatus: delivery.status, toStatus: to, changedBy: actor.userId, note });
}

/** Avant de remettre une commande, tous ses articles doivent être physiquement là : on réserve ceux qui étaient sur commande. */
async function ensureReserved(tx: Transaction, orderId: string): Promise<void> {
  const items = await tx.select({ id: orderItems.id, variantId: orderItems.variantId, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, orderId));
  const reserved = new Set((await tx.select({ sourceId: stockReservations.sourceId }).from(stockReservations)
    .where(and(eq(stockReservations.sourceType, 'order_item'), inArray(stockReservations.sourceId, items.map((i) => i.id)), eq(stockReservations.status, 'active')))).map((r) => r.sourceId));
  const missing = items.filter((i) => !reserved.has(i.id));
  if (missing.length) await reserveStock(tx, 'order_item', missing.map((i) => ({ variantId: i.variantId, quantity: i.quantity, sourceId: i.id })));
}

const itemIds = async (tx: Transaction, orderId: string) => (await tx.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.orderId, orderId))).map((i) => i.id);

/** Reste à payer d'une commande (jamais négatif). */
export const orderDue = (order: Pick<Order, 'grandTotal' | 'amountPaid'>) => (order.grandTotal > order.amountPaid ? order.grandTotal - order.amountPaid : 0n);

/**
 * Encaissement manuel d'une commande dans la transaction appelante : acompte ou solde. Paiement réussi, reçu
 * (« reçu d'acompte » s'il reste à payer, avec la situation), audit. Le premier paiement lève l'expiration de la
 * réservation : le client s'est engagé.
 */
export async function recordOrderPayment(tx: Transaction, order: Order, method: ManualMethod, amount: bigint, actor: Actor): Promise<CollectResult> {
  const due = orderDue(order);
  const problem = checkCollectAmount(amount, due);
  if (problem) throw new AppError(due <= 0n ? 'CONFLICT' : 'VALIDATION_FAILED', problem, { fieldErrors: { amount: problem } });
  const payment = await recordManualPayment(tx, { orderId: order.id, customerId: order.customerId, amount, method, collectedBy: actor.userId });
  const amountPaid = order.amountPaid + amount;
  const paid = amountPaid >= order.grandTotal;
  await tx.update(orders).set({ amountPaid, reservedUntil: null, ...(paid ? { paymentStatus: 'paid' as const, paidAt: new Date() } : {}) }).where(eq(orders.id, order.id));
  const receiptId = await issueReceipt(tx, {
    paymentId: payment.id, paymentReference: payment.reference, orderId: order.id, orderNumber: order.number, customerId: order.customerId,
    payerName: order.contactName, amount, methodLabel: PAYMENT_METHOD_LABELS[method] ?? method, providerReference: null,
    balance: { total: order.grandTotal, paidBefore: order.amountPaid },
  });
  await recordAudit(tx, {
    actor: toAuditActor(actor), action: 'order.payment_collected', entityType: 'order', entityId: order.id,
    after: { amount: amount.toString(), method, reference: payment.reference, remaining: (due - amount).toString() },
  });
  order.amountPaid = amountPaid;
  order.reservedUntil = null;
  if (paid) order.paymentStatus = 'paid';
  return { receiptId, amount, due: due - amount };
}

/** Encaisse tout le reste à payer (remise au client, vente au comptoir). */
export async function markPaid(tx: Transaction, order: Order, method: ManualMethod, actor: Actor): Promise<void> {
  const due = orderDue(order);
  if (due > 0n) await recordOrderPayment(tx, order, method, due, actor);
}

/** Sortie de stock et remise : la commande est terminée. */
export async function complete(tx: Transaction, order: Order, actor: Actor, options: { notify?: boolean } = {}): Promise<void> {
  await ensureReserved(tx, order.id);
  await consumeReservations(tx, 'order_item', await itemIds(tx, order.id), { type: 'sale', reference: order.number, performedBy: actor.userId });
  await transition(tx, order, 'completed', actor, undefined, options);
  await earnOrderPoints(tx, order);
  // Vente à crédit remise sans paiement : facture et échéance tout de suite.
  if (order.paymentMethod === 'on_account' && order.paymentStatus === 'unpaid') await invoiceCreditOrder(tx, order, actor);
}

/** Vente à crédit : on n'exige pas d'encaissement à la remise. */
const mustCollect = (order: Order) => order.paymentStatus === 'unpaid' && order.paymentMethod !== 'on_account';

const checkCode = (expected: string, given: string | null | undefined) => {
  if (!given || !safeEqual(expected, given.replace(/\s/g, ''))) throw new AppError('VALIDATION_FAILED', 'Code incorrect.', { fieldErrors: { code: 'Code incorrect' } });
};

export async function startPreparing(actor: Actor, orderId: string): Promise<void> {
  requirePermission(actor, 'orders.manage');
  await getDb().transaction(async (tx) => transition(tx, await lockOrder(tx, orderId), 'preparing', actor));
}

export async function markReadyForPickup(actor: Actor, orderId: string): Promise<void> {
  requirePermission(actor, 'orders.manage');
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    await ensureReserved(tx, order.id);
    await transition(tx, order, 'ready_for_pickup', actor);
  });
}

/**
 * Encaissement au garage d'une commande, avant ou au moment du retrait : tout le reste à payer par défaut, ou un
 * acompte. Chaque paiement a son reçu. Une vente à crédit se règle en totalité ici, ou sur sa facture après la remise.
 */
export async function collectOrderPayment(actor: Actor, orderId: string, method: ManualMethod, amount: bigint | null = null): Promise<CollectResult> {
  requirePermission(actor, 'payments.collect');
  return getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status === 'cancelled') throw new AppError('PRECONDITION_FAILED', 'Commande annulée.');
    if (order.paymentStatus === 'pending') throw new AppError('CONFLICT', 'Un paiement Mobile Money est en cours : attendez sa confirmation ou son échec.');
    if (order.paymentStatus !== 'unpaid') throw new AppError('PRECONDITION_FAILED', 'Cette commande n’est pas en attente de paiement.');
    const due = orderDue(order);
    if (order.paymentMethod === 'on_account' && amount !== null && amount !== due) {
      throw new AppError('VALIDATION_FAILED', 'Vente à crédit : un acompte s’encaisse sur la facture, après la remise.', { fieldErrors: { amount: 'Montant total attendu' } });
    }
    const result = await recordOrderPayment(tx, order, method, amount ?? due, actor);
    if (order.status === 'pending_payment') await transition(tx, order, 'confirmed', actor, result.due > 0n ? 'Acompte encaissé' : 'Paiement encaissé');
    return result;
  });
}

/** Encaissement de tout le reste à payer au garage. */
export async function collectPayment(actor: Actor, orderId: string, method: ManualMethod): Promise<void> {
  await collectOrderPayment(actor, orderId, method, null);
}

/** Retrait au garage : le client donne son code ; on encaisse si ce n'est pas déjà fait. */
export async function completePickup(actor: Actor, orderId: string, input: { code: string; collect: ManualMethod | null }): Promise<void> {
  requirePermission(actor, 'orders.manage');
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status !== 'ready_for_pickup') throw new AppError('PRECONDITION_FAILED', 'La commande n’est pas prête au retrait.');
    checkCode(pickupCode(order.id), input.code);
    if (order.paymentStatus === 'unpaid' && (mustCollect(order) || input.collect)) {
      if (!input.collect) throw new AppError('VALIDATION_FAILED', `Encaissez ${formatAmount(orderDue(order))} avant de remettre la commande.`, { fieldErrors: { collect: 'Encaissement obligatoire' } });
      requirePermission(actor, 'payments.collect');
      await markPaid(tx, order, input.collect, actor);
    }
    await complete(tx, order, actor);
  });
}

const alertDriver = (tx: Transaction, driverId: string, actor: Actor, title: string, body?: string) =>
  alertPerson(tx, driverId, actor, { kind: 'delivery', url: '/admin/tournees', title, body });

async function checkDriverAccess(actor: Actor, delivery: Delivery): Promise<void> {
  if (can(actor, 'deliveries.manage', 'orders.manage')) return;
  requirePermission(actor, 'deliveries.assigned');
  if (!actor.userId || delivery.driverUserId !== actor.userId) throw new AppError('FORBIDDEN', 'Cette livraison ne vous est pas affectée.');
}

export async function assignDriver(actor: Actor, orderId: string, driverUserId: string | null): Promise<void> {
  requirePermission(actor, 'deliveries.manage', 'orders.manage');
  if (driverUserId) {
    const { permissions } = await getUserPermissions(driverUserId);
    if (!permissions.has('deliveries.assigned')) throw new AppError('VALIDATION_FAILED', 'Cette personne n’a pas le rôle de livreur.', { fieldErrors: { driverUserId: 'Livreur invalide' } });
  }
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const delivery = await lockDelivery(tx, order.id);
    if (!['pending', 'assigned', 'failed'].includes(delivery.status) || ['completed', 'cancelled'].includes(order.status)) {
      throw new AppError('PRECONDITION_FAILED', 'La livraison est déjà en route ou terminée.');
    }
    await setDeliveryStatus(tx, delivery, driverUserId ? 'assigned' : 'pending', actor, { driverUserId });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'delivery.assigned', entityType: 'order', entityId: order.id, before: { driver: delivery.driverUserId }, after: { driver: driverUserId } });
    if (delivery.driverUserId === driverUserId) return;
    if (delivery.driverUserId) await alertDriver(tx, delivery.driverUserId, actor, `Livraison ${order.number} retirée de votre tournée`);
    if (driverUserId) {
      const address = order.shippingAddress;
      await alertDriver(tx, driverUserId, actor, `Livraison ${order.number} pour vous`, [address?.recipientName ?? order.contactName, address?.district ?? address?.city].filter(Boolean).join(' · '));
    }
  });
}

/** Départ du livreur : la commande passe « en livraison » et le client reçoit son code de remise. */
export async function dispatchOrder(actor: Actor, orderId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const delivery = await lockDelivery(tx, order.id);
    await checkDriverAccess(actor, delivery);
    if (!delivery.driverUserId) throw new AppError('PRECONDITION_FAILED', 'Affectez d’abord un livreur.');
    if (order.status !== 'preparing') throw new AppError('PRECONDITION_FAILED', 'La commande doit être en préparation pour partir en livraison.');
    await ensureReserved(tx, order.id);
    await setDeliveryStatus(tx, delivery, 'in_transit', actor, { departedAt: new Date(), attemptCount: delivery.attemptCount + 1 });
    await transition(tx, order, 'shipped', actor);
  });
}

/** Remise au client par le livreur : code de remise (si exigé) et encaissement à la livraison. */
export async function completeDelivery(actor: Actor, orderId: string, input: { code: string | null; collected: boolean }): Promise<void> {
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const delivery = await lockDelivery(tx, order.id);
    await checkDriverAccess(actor, delivery);
    if (order.status !== 'shipped' || delivery.status !== 'in_transit') throw new AppError('PRECONDITION_FAILED', 'Cette livraison n’est pas en cours.');
    const codeRequired = await getSetting('fulfillment.delivery_code_required', tx);
    if (codeRequired) checkCode(handoverCode(order.id), input.code);
    if (mustCollect(order)) {
      if (!input.collected) throw new AppError('VALIDATION_FAILED', `Encaissez ${formatAmount(orderDue(order))} avant de valider la livraison.`, { fieldErrors: { collected: 'Encaissement obligatoire' } });
      await markPaid(tx, order, 'cash_on_delivery', actor);
    }
    await setDeliveryStatus(tx, delivery, 'delivered', actor, { deliveredAt: new Date(), proofType: codeRequired ? 'code' : 'none' });
    await complete(tx, order, actor);
  });
}

/** Livraison impossible (absent, adresse introuvable…) : la commande revient en préparation. */
export async function failDelivery(actor: Actor, orderId: string, reason: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const delivery = await lockDelivery(tx, order.id);
    await checkDriverAccess(actor, delivery);
    if (delivery.status !== 'in_transit') throw new AppError('PRECONDITION_FAILED', 'Cette livraison n’est pas en cours.');
    await setDeliveryStatus(tx, delivery, 'failed', actor, { failureReason: reason }, reason);
    await transition(tx, order, 'preparing', actor, `Livraison échouée : ${reason}`);
    await raiseAlert(tx, { kind: 'delivery', permission: 'deliveries.manage', url: '/admin/livraisons', title: `Livraison ${order.number} impossible`, body: reason });
  });
}

async function cancel(tx: Transaction, order: Order, actor: Actor, reason: string): Promise<void> {
  await transition(tx, order, 'cancelled', actor, reason);
  await releaseReservations(tx, 'order_item', await itemIds(tx, order.id));
  await releaseCoupon(tx, order.id);
  const [delivery] = await tx.select().from(deliveries).where(eq(deliveries.orderId, order.id)).for('update');
  if (delivery && delivery.status !== 'delivered' && delivery.status !== 'failed') {
    await setDeliveryStatus(tx, delivery, 'failed', actor, { failureReason: 'Commande annulée' }, reason);
    if (delivery.driverUserId) await alertDriver(tx, delivery.driverUserId, actor, `Commande ${order.number} annulée : ne pas livrer`, reason);
  }
}

export async function cancelOrder(actor: Actor, orderId: string, reason: string): Promise<void> {
  requirePermission(actor, 'orders.manage');
  await getDb().transaction(async (tx) => cancel(tx, await lockOrder(tx, orderId), actor, reason));
}

/** Annulation par le client (compte ou lien de suivi), tant que rien n'est préparé ni payé. */
export async function cancelOrderAsCustomer(orderId: string, access: { customerId: string | null; token: string | null; userId: string | null }): Promise<void> {
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const allowed = (access.customerId && order.customerId === access.customerId) || (access.token && safeEqual(orderAccessToken(order.id), access.token));
    if (!allowed) throw new AppError('NOT_FOUND', 'Commande introuvable.');
    if (!customerCanCancel(order.status, order.paymentStatus)) throw new AppError('PRECONDITION_FAILED', 'Cette commande est déjà en préparation : contactez-nous pour l’annuler.');
    const actor: Actor = access.userId
      ? { type: 'user', userId: access.userId, name: order.contactName, isStaff: false, permissions: new Set() }
      : { ...systemActor('client'), permissions: new Set() };
    await cancel(tx, order, actor, 'Annulée par le client');
  });
}

/**
 * Règlement d'une vente à crédit déjà remise (donc facturée) : tout le solde ou un acompte, rattaché à la facture ;
 * la commande passe « payée » une fois le solde atteint.
 */
export async function collectCreditOrderPayment(actor: Actor, orderId: string, method: CounterMethod, amount: bigint | null): Promise<CollectResult> {
  requirePermission(actor, 'payments.collect');
  return getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const [invoice] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.orderId, order.id));
    if (order.paymentMethod !== 'on_account' || !invoice) throw new AppError('PRECONDITION_FAILED', 'Cette commande se règle avant ou au moment de la remise.');
    const result = await collectInvoicePaymentIn(tx, actor, invoice.id, method, amount, { orderInvoice: true });
    await syncOrderWithInvoice(tx, invoice.id);
    return result;
  });
}

/**
 * Numéro du bon de commande remis par un client professionnel. Modifiable tant que la commande n'est pas
 * facturée : la facture en garde une copie figée.
 */
export async function setOrderPurchaseOrder(actor: Actor, orderId: string, purchaseOrderNumber: string | null): Promise<void> {
  requirePermission(actor, 'orders.manage');
  await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const [invoice] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.orderId, order.id));
    if (invoice) throw new AppError('CONFLICT', `Commande déjà facturée (${invoice.number}) : le bon de commande ne peut plus changer.`);
    await tx.update(orders).set({ purchaseOrderNumber }).where(eq(orders.id, order.id));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'order.purchase_order_set', entityType: 'order', entityId: order.id,
      before: { purchaseOrderNumber: order.purchaseOrderNumber }, after: { purchaseOrderNumber },
    });
  });
}

/** Tâche planifiée : annule les commandes non payées dont la réservation a expiré. */
export async function expireOrders(now = new Date()): Promise<number> {
  const due = await getDb().select({ id: orders.id }).from(orders)
    .where(and(inArray(orders.status, ['pending_payment', 'confirmed']), eq(orders.paymentStatus, 'unpaid'), lt(orders.reservedUntil, now))).limit(200);
  let count = 0;
  for (const { id } of due) {
    try {
      await getDb().transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update', { skipLocked: true });
        if (!order || order.paymentStatus !== 'unpaid' || !order.reservedUntil || order.reservedUntil >= now || !['pending_payment', 'confirmed'].includes(order.status)) return;
        await cancel(tx, order, systemActor('orders.expire'), 'Délai de réservation dépassé');
        count++;
      });
    } catch (error) {
      logger.error('Expiration de commande impossible', { orderId: id, error: (error as Error).message });
    }
  }
  return count;
}
