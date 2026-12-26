import 'server-only';
import { eq } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { customers } from '../infra/schema';

export interface CustomerCredit {
  allowed: boolean;
  limit: bigint | null;
  termsDays: number | null;
}

/** Conditions de paiement différé d'un client (null : client introuvable). */
export async function customerCredit(executor: Executor, customerId: string): Promise<CustomerCredit | null> {
  const [row] = await executor.select({ allowed: customers.creditAllowed, limit: customers.creditLimit, termsDays: customers.paymentTermsDays })
    .from(customers).where(eq(customers.id, customerId));
  return row ?? null;
}

/**
 * Autorise (ou retire) le paiement différé : réservé aux responsables des paiements, tracé dans le journal.
 * Retirer l'autorisation n'efface pas les dettes en cours : elles restent à recouvrer.
 */
export async function setCustomerCredit(actor: Actor, customerId: string, input: CustomerCredit): Promise<void> {
  requirePermission(actor, 'payments.manage');
  if (input.limit !== null && input.limit < 0n) throw new AppError('VALIDATION_FAILED', 'Plafond invalide.', { fieldErrors: { limit: 'Montant positif attendu' } });
  if (input.termsDays !== null && (input.termsDays < 1 || input.termsDays > 365)) {
    throw new AppError('VALIDATION_FAILED', 'Délai de paiement : entre 1 et 365 jours.', { fieldErrors: { termsDays: 'Entre 1 et 365 jours' } });
  }
  await getDb().transaction(async (tx) => {
    const [before] = await tx.select().from(customers).where(eq(customers.id, customerId)).for('update');
    if (!before) throw new AppError('NOT_FOUND', 'Client introuvable.');
    if (before.anonymizedAt) throw new AppError('CONFLICT', 'Ce client a été anonymisé.');
    await tx.update(customers).set({ creditAllowed: input.allowed, creditLimit: input.limit, paymentTermsDays: input.termsDays }).where(eq(customers.id, customerId));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'customer.credit_changed', entityType: 'customer', entityId: customerId,
      before: { allowed: before.creditAllowed, limit: before.creditLimit?.toString() ?? null, termsDays: before.paymentTermsDays },
      after: { allowed: input.allowed, limit: input.limit?.toString() ?? null, termsDays: input.termsDays },
    });
  });
}
