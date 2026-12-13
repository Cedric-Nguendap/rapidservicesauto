import 'server-only';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { getPaymentGateway, type MobileMoneyOperator, type PaymentGateway } from '@/integrations/pawapay';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { logger } from '@/platform/logger';
import { nextNumber } from '@/platform/sequences';
import { maskMsisdn } from '../domain/labels';
import { paymentEvents, payments, refunds } from '../infra/schema';
import type { PaymentTarget } from './manual';

export { getPaymentGateway };
export const ACTIVE_STATUSES = ['initiated', 'submitted', 'pending'] as const;

let operatorCache: { at: number; gateway: PaymentGateway; list: MobileMoneyOperator[] } | null = null;
/** Opérateurs proposés : configuration active du compte PawaPay, gardée 10 minutes. */
export async function listOperators(): Promise<MobileMoneyOperator[]> {
  const gateway = await getPaymentGateway();
  if (!gateway) return [];
  if (operatorCache?.gateway === gateway && Date.now() - operatorCache.at < 10 * 60_000) return operatorCache.list;
  try {
    const list = (await gateway.operators('GAB', 'XAF')).filter((o) => o.status !== 'CLOSED');
    operatorCache = { at: Date.now(), gateway, list };
    return list;
  } catch (error) {
    logger.error('Opérateurs Mobile Money indisponibles', { error: (error as Error).message });
    return operatorCache?.list ?? [];
  }
}

export async function predictOperator(msisdn: string): Promise<string | null> {
  const gateway = await getPaymentGateway();
  return gateway ? gateway.predictOperator(msisdn).catch(() => null) : null;
}

/** Enregistre un échange avec le prestataire ; renvoie false si cet événement est déjà connu. */
export async function recordPaymentEvent(executor: Executor, input: {
  paymentId?: string | null; refundId?: string | null; kind: (typeof paymentEvents.$inferInsert)['kind']; providerStatus?: string | null; payload?: unknown; dedupeKey: string; error?: string;
}): Promise<boolean> {
  const masked = JSON.parse(JSON.stringify(input.payload ?? null, (key, value: unknown) =>
    (key === 'phoneNumber' || key === 'msisdn') && typeof value === 'string' ? maskMsisdn(value) : typeof value === 'bigint' ? value.toString() : value));
  const rows = await executor.insert(paymentEvents).values({
    paymentId: input.paymentId ?? null, refundId: input.refundId ?? null, provider: 'pawapay', kind: input.kind, providerStatus: input.providerStatus ?? null,
    payload: masked, dedupeKey: input.dedupeKey, processedAt: new Date(), processingError: input.error ?? null,
  }).onConflictDoNothing({ target: paymentEvents.dedupeKey }).returning({ id: paymentEvents.id });
  return rows.length > 0;
}

/** Crée le paiement AVANT l'appel au prestataire : en cas de coupure, on revérifie avec le même identifiant. */
export async function createOnlinePayment(
  tx: Transaction,
  input: PaymentTarget & { customerId: string; amount: bigint; msisdn: string; operator: string; metadata?: Record<string, unknown> },
) {
  const reference = await nextNumber(tx, 'PAY');
  const depositId = crypto.randomUUID();
  const [row] = await tx.insert(payments).values({
    reference, method: 'mobile_money_online', provider: 'pawapay', providerTransactionId: depositId, orderId: input.orderId ?? null, invoiceId: input.invoiceId ?? null, customerId: input.customerId, metadata: input.metadata ?? null,
    amount: input.amount, payerMsisdn: input.msisdn, providerChannel: input.operator, status: 'initiated', idempotencyKey: `deposit:${depositId}`,
    nextCheckAt: new Date(Date.now() + 30_000),
  }).returning();
  return row!;
}

export async function lockPayment(tx: Transaction, id: string) {
  const [row] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
  return row ?? null;
}

export const getPayment = async (id: string) => (await getDb().select().from(payments).where(eq(payments.id, id)))[0] ?? null;
export const findPaymentByDeposit = async (depositId: string) => (await getDb().select().from(payments).where(eq(payments.providerTransactionId, depositId)))[0] ?? null;
export const activePaymentForOrder = async (orderId: string) =>
  (await getDb().select().from(payments).where(and(eq(payments.orderId, orderId), inArray(payments.status, [...ACTIVE_STATUSES]))))[0] ?? null;
export const lastOnlinePaymentForOrder = async (orderId: string) =>
  (await getDb().select().from(payments).where(and(eq(payments.orderId, orderId), eq(payments.provider, 'pawapay'))).orderBy(desc(payments.createdAt)).limit(1))[0] ?? null;
export const activePaymentForInvoice = async (invoiceId: string) =>
  (await getDb().select().from(payments).where(and(eq(payments.invoiceId, invoiceId), inArray(payments.status, [...ACTIVE_STATUSES]))))[0] ?? null;
export const lastOnlinePaymentForInvoice = async (invoiceId: string) =>
  (await getDb().select().from(payments).where(and(eq(payments.invoiceId, invoiceId), eq(payments.provider, 'pawapay'))).orderBy(desc(payments.createdAt)).limit(1))[0] ?? null;

export async function duePaymentIds(limit = 50): Promise<string[]> {
  const rows = await getDb().select({ id: payments.id }).from(payments)
    .where(and(inArray(payments.status, [...ACTIVE_STATUSES]), eq(payments.provider, 'pawapay'), lte(payments.nextCheckAt, new Date()))).limit(limit);
  return rows.map((r) => r.id);
}

export async function dueRefundIds(limit = 50): Promise<string[]> {
  const rows = await getDb().select({ id: refunds.id }).from(refunds)
    .where(and(eq(refunds.status, 'submitted'), lte(refunds.nextCheckAt, new Date()))).limit(limit);
  return rows.map((r) => r.id);
}

export async function createRefund(tx: Transaction, input: { paymentId: string; amount: bigint; reason: string; requestedBy: string | null; online: boolean }) {
  const reference = await nextNumber(tx, 'RMB');
  const [row] = await tx.insert(refunds).values({
    reference, paymentId: input.paymentId, amount: input.amount, reason: input.reason, requestedBy: input.requestedBy,
    providerRefundId: input.online ? crypto.randomUUID() : null, status: input.online ? 'requested' : 'completed', completedAt: input.online ? null : new Date(),
  }).returning();
  return row!;
}

export async function lockRefund(tx: Transaction, id: string) {
  const [row] = await tx.select().from(refunds).where(eq(refunds.id, id)).for('update');
  return row ?? null;
}
export const getRefund = async (id: string) => (await getDb().select().from(refunds).where(eq(refunds.id, id)))[0] ?? null;
export const findRefundByProviderId = async (refundId: string) => (await getDb().select().from(refunds).where(eq(refunds.providerRefundId, refundId)))[0] ?? null;

/** Montant déjà remboursé ou en cours de remboursement pour un paiement. */
export async function refundedForPayments(executor: Executor, paymentIds: string[]): Promise<Map<string, bigint>> {
  if (!paymentIds.length) return new Map();
  const rows = await executor.select({ paymentId: refunds.paymentId, total: sql<string>`sum(${refunds.amount})::text` }).from(refunds)
    .where(and(inArray(refunds.paymentId, paymentIds), inArray(refunds.status, ['requested', 'submitted', 'completed']))).groupBy(refunds.paymentId);
  return new Map(rows.map((r) => [r.paymentId, BigInt(r.total)]));
}
