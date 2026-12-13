import 'server-only';
import { asc, eq, type SQL } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { nextNumber } from '@/platform/sequences';
import { payments } from '../infra/schema';

export type ManualMethod = 'cash_counter' | 'cash_on_delivery' | 'card_terminal' | 'bank_transfer' | 'other';

/** Ce que règle un paiement : une commande ou une facture d'atelier. */
export type PaymentTarget = { orderId: string; invoiceId?: never } | { invoiceId: string; orderId?: never };

/** Encaissement saisi par le personnel : immédiatement « réussi », car l'argent est en main. */
export async function recordManualPayment(
  tx: Transaction,
  input: PaymentTarget & { customerId: string; amount: bigint; method: ManualMethod; collectedBy: string | null },
): Promise<{ id: string; reference: string }> {
  const reference = await nextNumber(tx, 'PAY');
  const [row] = await tx.insert(payments).values({
    reference, method: input.method, provider: 'manual', orderId: input.orderId ?? null, invoiceId: input.invoiceId ?? null, customerId: input.customerId, amount: input.amount,
    status: 'completed', completedAt: new Date(), collectedBy: input.collectedBy, initiatedBy: input.collectedBy, idempotencyKey: `manual:${reference}`,
  }).returning({ id: payments.id });
  return { id: row!.id, reference };
}

const paymentsWhere = (where: SQL, executor: Executor) =>
  executor.select({
    id: payments.id, reference: payments.reference, method: payments.method, provider: payments.provider, status: payments.status, amount: payments.amount,
    completedAt: payments.completedAt, createdAt: payments.createdAt, collectedBy: users.name, failureMessage: payments.failureMessage, failureCode: payments.failureCode,
  }).from(payments).leftJoin(users, eq(users.id, payments.collectedBy)).where(where).orderBy(asc(payments.createdAt));

export const listPaymentsForOrder = (orderId: string, executor: Executor = getDb()) => paymentsWhere(eq(payments.orderId, orderId), executor);
export const listPaymentsForInvoice = (invoiceId: string, executor: Executor = getDb()) => paymentsWhere(eq(payments.invoiceId, invoiceId), executor);
