import 'server-only';
import { and, count, desc, eq, ilike, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { orders } from '@/modules/sales/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { paymentReconciliations, payments, reconciliationItems, refunds } from '../infra/schema';

export async function listPayments(actor: Actor, filter: { status?: string; method?: string; q?: string; page?: number }, pageSize = 30) {
  requirePermission(actor, 'payments.read');
  const conditions: (SQL | undefined)[] = [];
  if (filter.status) conditions.push(eq(payments.status, filter.status as (typeof payments.$inferSelect)['status']));
  if (filter.method) conditions.push(eq(payments.method, filter.method as (typeof payments.$inferSelect)['method']));
  if (filter.q?.trim()) conditions.push(or(ilike(payments.reference, `%${filter.q.trim()}%`), ilike(orders.number, `%${filter.q.trim()}%`)));
  const where = and(...conditions);
  const page = Math.max(1, filter.page ?? 1);
  const [rows, [total]] = await Promise.all([
    getDb().select({
      id: payments.id, reference: payments.reference, method: payments.method, provider: payments.provider, status: payments.status, amount: payments.amount,
      channel: payments.providerChannel, failureCode: payments.failureCode, createdAt: payments.createdAt, completedAt: payments.completedAt,
      orderId: orders.id, orderNumber: orders.number, customer: orders.contactName, collectedBy: users.name,
    }).from(payments).leftJoin(orders, eq(orders.id, payments.orderId)).leftJoin(users, eq(users.id, payments.collectedBy))
      .where(where).orderBy(desc(payments.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    getDb().select({ n: count() }).from(payments).leftJoin(orders, eq(orders.id, payments.orderId)).where(where),
  ]);
  return { rows, total: total?.n ?? 0, pageCount: Math.max(1, Math.ceil((total?.n ?? 0) / pageSize)) };
}

export async function listRefundsForPayments(paymentIds: string[]) {
  if (!paymentIds.length) return [];
  return getDb().select({
    id: refunds.id, reference: refunds.reference, paymentId: refunds.paymentId, amount: refunds.amount, status: refunds.status, reason: refunds.reason,
    failureCode: refunds.failureCode, createdAt: refunds.createdAt, completedAt: refunds.completedAt, by: users.name,
  }).from(refunds).leftJoin(users, eq(users.id, refunds.requestedBy)).where(inArray(refunds.paymentId, paymentIds)).orderBy(desc(refunds.createdAt));
}

export async function listReconciliations(actor: Actor) {
  requirePermission(actor, 'payments.manage');
  const [runs, open] = await Promise.all([
    getDb().select().from(paymentReconciliations).orderBy(desc(paymentReconciliations.createdAt)).limit(10),
    getDb().select({
      id: reconciliationItems.id, issue: reconciliationItems.issue, detail: reconciliationItems.detail, createdAt: reconciliationItems.createdAt,
      paymentId: payments.id, reference: payments.reference, amount: payments.amount, status: payments.status, orderId: orders.id, orderNumber: orders.number,
    }).from(reconciliationItems).innerJoin(payments, eq(payments.id, reconciliationItems.paymentId)).leftJoin(orders, eq(orders.id, payments.orderId))
      .where(isNull(reconciliationItems.resolvedAt)).orderBy(desc(reconciliationItems.createdAt)).limit(100),
  ]);
  return { runs, open };
}

export async function resolveReconciliationItem(actor: Actor, id: string, note: string): Promise<void> {
  requirePermission(actor, 'payments.manage');
  await getDb().transaction(async (tx) => {
    const [row] = await tx.update(reconciliationItems).set({ resolvedAt: new Date(), resolvedBy: actor.userId, note })
      .where(and(eq(reconciliationItems.id, id), isNull(reconciliationItems.resolvedAt))).returning();
    if (!row) throw new AppError('NOT_FOUND', 'Écart introuvable ou déjà traité.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'payment.reconciliation_resolved', entityType: 'payment', entityId: row.paymentId, reason: note });
  });
}
