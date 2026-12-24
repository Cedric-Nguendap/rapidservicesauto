import 'server-only';
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { applyMovement } from '@/modules/inventory';
import { notify } from '@/modules/notifications';
import { raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { withVat } from '@/platform/money/tax';
import { getSetting } from '@/platform/settings';
import { contains } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { safeEqual } from '@/platform/security/tokens';
import { nextNumber } from '@/platform/sequences';
import { canMoveReturn, checkReturnLines, OPEN_RETURN_STATUSES, RETURN_STATUS_LABELS, returnable, type ReturnStatus } from '../domain/returns';
import { orderItems, orders, returnRequestLines, returnRequests } from '../infra/schema';
import { orderAccessToken, orderUrl } from './checkout';
import { refundOrder } from './online-payment';

type ReturnRequest = typeof returnRequests.$inferSelect;
export type ReturnAccess = { customerId: string | null; token: string | null };

/** Articles d'une commande et ce qui reste retournable (hors quantités déjà demandées dans un retour ouvert). */
async function returnableItems(executor: Transaction | ReturnType<typeof getDb>, orderId: string) {
  const items = await executor.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.createdAt));
  const pending = await executor.select({ orderItemId: returnRequestLines.orderItemId, qty: sql<number>`sum(${returnRequestLines.quantity})::int` })
    .from(returnRequestLines).innerJoin(returnRequests, eq(returnRequests.id, returnRequestLines.returnRequestId))
    .where(and(eq(returnRequests.orderId, orderId), inArray(returnRequests.status, OPEN_RETURN_STATUSES))).groupBy(returnRequestLines.orderItemId);
  const byItem = new Map(pending.map((p) => [p.orderItemId, p.qty]));
  return items.map((i) => {
    const row = { ...i, pending: byItem.get(i.id) ?? 0 };
    return { ...row, returnable: returnable(row) };
  });
}

const allowed = (order: typeof orders.$inferSelect, access: ReturnAccess) =>
  (access.customerId !== null && order.customerId === access.customerId) || (!!access.token && safeEqual(orderAccessToken(order.id), access.token));

/**
 * Demande de retour en ligne par le client : ouverte pendant `returns.window_days` jours après la remise.
 * Paramètre vide : demandes en ligne fermées (l'équipe peut toujours enregistrer un retour).
 */
export async function customerReturnWindow(order: { status: string; completedAt: Date | null }, executor: Executor = getDb()): Promise<{ open: boolean; until: Date | null }> {
  const days = await getSetting('returns.window_days', executor);
  if (!days || order.status !== 'completed' || !order.completedAt) return { open: false, until: null };
  const until = new Date(order.completedAt.getTime() + days * 86_400_000);
  return { open: until > new Date(), until };
}

/**
 * Ce qui reste retournable sur une commande remise (`null` : commande inaccessible, pas encore remise,
 * ou délai de retour en ligne dépassé pour le client). Accès client (compte ou lien signé) ou équipe (`orders.manage`).
 */
export async function getReturnableOrder(number: string, by: ReturnAccess | { actor: Actor }) {
  if ('actor' in by) requirePermission(by.actor, 'orders.manage');
  const [order] = await getDb().select().from(orders).where(eq(orders.number, number.toUpperCase()));
  if (!order || ('actor' in by ? false : !allowed(order, by)) || order.status !== 'completed') return null;
  if (!('actor' in by) && !(await customerReturnWindow(order)).open) return null;
  return { id: order.id, number: order.number, items: await returnableItems(getDb(), order.id) };
}

export interface ReturnInput {
  reason: string;
  lines: { orderItemId: string; quantity: number }[];
}

/** Demande de retour, par le client (compte ou lien signé) ou saisie par l'équipe pour lui. */
export async function requestReturn(by: { access: ReturnAccess } | { actor: Actor }, orderId: string, input: ReturnInput): Promise<{ id: string; number: string }> {
  if ('actor' in by) requirePermission(by.actor, 'orders.manage');
  if (!input.reason.trim()) throw new AppError('VALIDATION_FAILED', 'Expliquez la raison du retour.', { fieldErrors: { reason: 'Motif obligatoire' } });
  return getDb().transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order || ('access' in by && !allowed(order, by.access))) throw new AppError('NOT_FOUND', 'Commande introuvable.');
    if (order.status !== 'completed') throw new AppError('PRECONDITION_FAILED', 'Un retour se demande une fois la commande remise.');
    if ('access' in by && !(await customerReturnWindow(order, tx)).open) {
      throw new AppError('PRECONDITION_FAILED', 'Le délai de demande de retour en ligne est dépassé : contactez le garage.');
    }
    const items = await returnableItems(tx, order.id);
    const problem = checkReturnLines(items, input.lines);
    if (problem) throw new AppError('VALIDATION_FAILED', problem);

    const number = await nextNumber(tx, 'RET');
    const requestedBy = 'actor' in by ? by.actor.userId : null;
    const [request] = await tx.insert(returnRequests).values({ number, orderId: order.id, customerId: order.customerId, reason: input.reason.trim(), requestedBy }).returning();
    await tx.insert(returnRequestLines).values(input.lines.filter((l) => l.quantity > 0).map((l) => ({ returnRequestId: request!.id, orderItemId: l.orderItemId, quantity: l.quantity })));
    await recordAudit(tx, {
      // Demande du client en ligne : action système, le client est identifié dans le détail.
      actor: 'actor' in by ? toAuditActor(by.actor) : { type: 'system' }, action: 'return.requested', entityType: 'order', entityId: order.id,
      after: { number, ...('access' in by ? { customerId: order.customerId } : {}) }, reason: input.reason,
    });
    await notifyCustomer(tx, request!, order, 'requested');
    if ('access' in by) {
      await raiseAlert(tx, {
        kind: 'return', permission: 'orders.manage', url: `/admin/retours/${request!.id}`,
        title: `Retour demandé ${number}`, body: `Commande ${order.number} · ${order.contactName}`,
      });
    }
    return { id: request!.id, number };
  });
}

async function notifyCustomer(tx: Transaction, request: ReturnRequest, order: typeof orders.$inferSelect, status: ReturnStatus) {
  await notify(tx, {
    event: 'return.status', to: { email: order.contactEmail, phone: order.contactPhone, customerId: order.customerId }, dedupeKey: `return:${request.id}:${status}`,
    data: {
      name: order.contactName, number: request.number, order: order.number, status: RETURN_STATUS_LABELS[status].toLowerCase(),
      note: request.resolution ?? '', url: orderUrl(order.number, order.id),
    },
  });
}

async function lockReturn(tx: Transaction, id: string) {
  const [request] = await tx.select().from(returnRequests).where(eq(returnRequests.id, id)).for('update');
  if (!request) throw new AppError('NOT_FOUND', 'Retour introuvable.');
  const [order] = await tx.select().from(orders).where(eq(orders.id, request.orderId));
  return { request, order: order! };
}

async function move(tx: Transaction, actor: Actor, request: ReturnRequest, order: typeof orders.$inferSelect, to: ReturnStatus, changes: Partial<ReturnRequest> = {}) {
  if (!canMoveReturn(request.status, to)) {
    throw new AppError('PRECONDITION_FAILED', `Retour « ${RETURN_STATUS_LABELS[request.status].toLowerCase()} » : passage à « ${RETURN_STATUS_LABELS[to].toLowerCase()} » impossible.`);
  }
  const [row] = await tx.update(returnRequests).set({ ...changes, status: to, handledBy: actor.userId }).where(eq(returnRequests.id, request.id)).returning();
  await recordAudit(tx, {
    actor: toAuditActor(actor), action: `return.${to}`, entityType: 'order', entityId: order.id,
    before: { status: request.status }, after: { status: to, number: request.number }, reason: changes.resolution ?? undefined,
  });
  await notifyCustomer(tx, row!, order, to);
}

/** Acceptation (le client rapporte les pièces) ou refus motivé. */
export async function decideReturn(actor: Actor, id: string, decision: 'approved' | 'rejected', note: string | null): Promise<void> {
  requirePermission(actor, 'orders.manage');
  if (decision === 'rejected' && !note?.trim()) throw new AppError('VALIDATION_FAILED', 'Indiquez au client pourquoi le retour est refusé.', { fieldErrors: { note: 'Motif obligatoire' } });
  await getDb().transaction(async (tx) => {
    const { request, order } = await lockReturn(tx, id);
    await move(tx, actor, request, order, decision, { resolution: note?.trim() || null });
  });
}

/**
 * Réception des pièces : les quantités retournées sont comptées sur la commande, celles revendables
 * reviennent en stock (mouvement « retour client » unique par ligne).
 */
export async function receiveReturn(actor: Actor, id: string, restock: Map<string, number>): Promise<void> {
  requirePermission(actor, 'orders.manage');
  await getDb().transaction(async (tx) => {
    const { request, order } = await lockReturn(tx, id);
    if (request.status !== 'approved') throw new AppError('PRECONDITION_FAILED', 'Seul un retour accepté peut être réceptionné.');
    const lines = await tx.select({ line: returnRequestLines, item: orderItems }).from(returnRequestLines)
      .innerJoin(orderItems, eq(orderItems.id, returnRequestLines.orderItemId)).where(eq(returnRequestLines.returnRequestId, id)).orderBy(asc(orderItems.variantId));
    for (const { line, item } of lines) {
      const back = restock.get(line.id) ?? 0;
      if (!Number.isInteger(back) || back < 0 || back > line.quantity) throw new AppError('VALIDATION_FAILED', `Remise en stock : entre 0 et ${line.quantity} pour ${item.productName}.`);
      await tx.update(returnRequestLines).set({ restock: back }).where(eq(returnRequestLines.id, line.id));
      await tx.update(orderItems).set({ qtyReturned: sql`${orderItems.qtyReturned} + ${line.quantity}` }).where(eq(orderItems.id, item.id));
      if (back > 0) {
        await applyMovement(tx, {
          variantId: item.variantId, type: 'customer_return', quantity: back, reference: request.number, reason: `Retour de la commande ${order.number}`,
          performedBy: actor.userId, idempotencyKey: `return_line:${line.id}:restock`,
        });
      }
    }
    await move(tx, actor, request, order, 'received');
  });
}

/** Montant proposé au remboursement : prix payés des articles retournés. */
/** Valeur des articles retournés, TVA de la commande comprise (prix des lignes hors taxes, sauf commandes antérieures). */
async function returnValue(executor: Transaction | ReturnType<typeof getDb>, id: string, order: Pick<typeof orders.$inferSelect, 'taxRateBps' | 'pricesIncludeTax'>): Promise<bigint> {
  const [row] = await executor.select({ total: sql<string>`coalesce(sum(${returnRequestLines.quantity} * ${orderItems.unitPrice}), 0)::text` })
    .from(returnRequestLines).innerJoin(orderItems, eq(orderItems.id, returnRequestLines.orderItemId)).where(eq(returnRequestLines.returnRequestId, id));
  const lines = BigInt(row?.total ?? '0');
  return order.pricesIncludeTax ? lines : withVat(lines, order.taxRateBps);
}

/** Remboursement (Mobile Money ou manuel selon le paiement d'origine), puis retour « remboursé ». */
export async function refundReturn(actor: Actor, id: string, amount: bigint): Promise<{ state: 'completed' | 'pending' | 'failed'; message?: string }> {
  requirePermission(actor, 'orders.manage');
  const [request] = await getDb().select().from(returnRequests).where(eq(returnRequests.id, id));
  if (!request) throw new AppError('NOT_FOUND', 'Retour introuvable.');
  if (request.status !== 'received') throw new AppError('PRECONDITION_FAILED', 'Réceptionnez les pièces avant de rembourser.');
  const result = await refundOrder(actor, request.orderId, { amount, reason: `Retour ${request.number}` });
  if (result.state === 'failed') return result;
  await getDb().transaction(async (tx) => {
    const locked = await lockReturn(tx, id);
    await move(tx, actor, locked.request, locked.order, 'refunded', { refundAmount: amount });
  });
  return result;
}

/** Clôture sans remboursement (échange, réparation, avoir en magasin…), avec la solution retenue. */
export async function closeReturn(actor: Actor, id: string, resolution: string): Promise<void> {
  requirePermission(actor, 'orders.manage');
  if (!resolution.trim()) throw new AppError('VALIDATION_FAILED', 'Indiquez la solution retenue.', { fieldErrors: { resolution: 'Obligatoire' } });
  await getDb().transaction(async (tx) => {
    const { request, order } = await lockReturn(tx, id);
    await move(tx, actor, request, order, 'closed', { resolution: resolution.trim() });
  });
}

/* ---------- Consultation ---------- */

export const RETURN_VIEWS = { a_traiter: 'À traiter', termines: 'Terminés', tous: 'Tous' } as const;
export type ReturnView = keyof typeof RETURN_VIEWS;
const VIEW: Record<ReturnView, ReturnStatus[] | null> = { a_traiter: ['requested', 'approved', 'received'], termines: ['rejected', 'refunded', 'closed'], tous: null };

export async function listReturns(actor: Actor, { view = 'a_traiter', q }: { view?: ReturnView; q?: string } = {}) {
  requirePermission(actor, 'orders.read');
  const term = q?.trim();
  return getDb().select({
    id: returnRequests.id, number: returnRequests.number, status: returnRequests.status, createdAt: returnRequests.createdAt, reason: returnRequests.reason,
    orderId: orders.id, orderNumber: orders.number, customerName: orders.contactName,
  }).from(returnRequests).innerJoin(orders, eq(orders.id, returnRequests.orderId))
    .where(and(VIEW[view] ? inArray(returnRequests.status, VIEW[view]!) : undefined, term ? or(ilike(returnRequests.number, contains(term)), ilike(orders.number, contains(term)), ilike(orders.contactName, contains(term))) : undefined))
    .orderBy(desc(returnRequests.createdAt)).limit(100);
}

export async function countReturnsToHandle(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(returnRequests).where(inArray(returnRequests.status, ['requested', 'approved', 'received']));
  return row?.n ?? 0;
}

export async function getReturn(actor: Actor, id: string) {
  requirePermission(actor, 'orders.read');
  const db = getDb();
  const [row] = await db.select({ request: returnRequests, order: orders }).from(returnRequests).innerJoin(orders, eq(orders.id, returnRequests.orderId)).where(eq(returnRequests.id, id));
  if (!row) return null;
  const lines = await db.select({ line: returnRequestLines, item: orderItems }).from(returnRequestLines)
    .innerJoin(orderItems, eq(orderItems.id, returnRequestLines.orderItemId)).where(eq(returnRequestLines.returnRequestId, id));
  return {
    ...row.request, order: row.order, value: await returnValue(db, id, row.order), refundable: row.order.amountPaid - row.order.amountRefunded,
    lines: lines.map(({ line, item }) => ({ ...line, description: item.variantLabel ? `${item.productName} — ${item.variantLabel}` : item.productName, sku: item.sku, unitPrice: item.unitPrice })),
  };
}

/** Retours d'une commande (fiche commande, suivi client). */
export async function listReturnsForOrder(orderId: string) {
  return getDb().select({ id: returnRequests.id, number: returnRequests.number, status: returnRequests.status, resolution: returnRequests.resolution, createdAt: returnRequests.createdAt })
    .from(returnRequests).where(eq(returnRequests.orderId, orderId)).orderBy(desc(returnRequests.createdAt));
}
