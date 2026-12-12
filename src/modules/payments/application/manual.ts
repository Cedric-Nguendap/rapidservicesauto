import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { nextNumber } from '@/platform/sequences';
import { payments } from '../infra/schema';

export type ManualMethod = 'cash_counter' | 'cash_on_delivery' | 'card_terminal' | 'bank_transfer' | 'other';

/** Encaissement saisi par le personnel : immédiatement « réussi », car l'argent est en main. */
export async function recordManualPayment(
  tx: Transaction,
  input: { orderId: string; customerId: string; amount: bigint; method: ManualMethod; collectedBy: string | null },
): Promise<{ id: string; reference: string }> {
  const reference = await nextNumber(tx, 'PAY');
  const [row] = await tx.insert(payments).values({
    reference, method: input.method, provider: 'manual', orderId: input.orderId, customerId: input.customerId, amount: input.amount,
    status: 'completed', completedAt: new Date(), collectedBy: input.collectedBy, initiatedBy: input.collectedBy, idempotencyKey: `manual:${reference}`,
  }).returning({ id: payments.id });
  return { id: row!.id, reference };
}

export const listPaymentsForOrder = (orderId: string, executor: Executor = getDb()) =>
  executor.select({
    id: payments.id, reference: payments.reference, method: payments.method, provider: payments.provider, status: payments.status, amount: payments.amount,
    completedAt: payments.completedAt, createdAt: payments.createdAt, collectedBy: users.name, failureMessage: payments.failureMessage, failureCode: payments.failureCode,
  }).from(payments).leftJoin(users, eq(users.id, payments.collectedBy)).where(eq(payments.orderId, orderId)).orderBy(asc(payments.createdAt));
