import 'server-only';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { addresses } from '../infra/schema';

export interface AddressInput {
  label: string | null; recipientName: string; phone: string; city: string; district: string | null; landmark: string | null;
  street: string | null; additionalInfo: string | null; isDefault: boolean; deliveryZoneId?: string | null;
}

const live = (customerId: string) => and(eq(addresses.customerId, customerId), isNull(addresses.archivedAt));

export const listAddresses = (customerId: string, executor: Executor = getDb()) =>
  executor.select().from(addresses).where(live(customerId)).orderBy(desc(addresses.isDefault), asc(addresses.createdAt));

export async function getAddress(customerId: string, id: string, executor: Executor = getDb()) {
  const [row] = await executor.select().from(addresses).where(and(live(customerId), eq(addresses.id, id)));
  return row ?? null;
}

/** Crée ou modifie une adresse du client. La première adresse devient l'adresse par défaut. */
export async function saveAddress(customerId: string, id: string | null, input: AddressInput): Promise<string> {
  if (!input.district && !input.landmark && !input.street) {
    throw new AppError('VALIDATION_FAILED', 'Indiquez au moins le quartier, un repère ou la rue pour que le livreur vous trouve.', { fieldErrors: { landmark: 'Quartier, repère ou rue obligatoire' } });
  }
  return getDb().transaction(async (tx) => {
    const existing = await tx.select({ id: addresses.id }).from(addresses).where(live(customerId)).for('update');
    if (id && !existing.some((a) => a.id === id)) throw new AppError('NOT_FOUND', 'Adresse introuvable.');
    const isDefault = input.isDefault || existing.length === 0 || (existing.length === 1 && existing[0]!.id === id);
    if (isDefault) await tx.update(addresses).set({ isDefault: false }).where(live(customerId));
    const values = { ...input, isDefault };
    if (id) {
      await tx.update(addresses).set(values).where(eq(addresses.id, id));
      return id;
    }
    const [row] = await tx.insert(addresses).values({ ...values, customerId }).returning({ id: addresses.id });
    return row!.id;
  });
}

/** Archive l'adresse (les commandes passées en gardent une copie) ; une autre devient l'adresse par défaut. */
export async function archiveAddress(customerId: string, id: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [row] = await tx.update(addresses).set({ archivedAt: new Date(), isDefault: false }).where(and(live(customerId), eq(addresses.id, id))).returning();
    if (!row) throw new AppError('NOT_FOUND', 'Adresse introuvable.');
    if (row.isDefault || !(await tx.select({ id: addresses.id }).from(addresses).where(and(live(customerId), eq(addresses.isDefault, true)))).length) {
      const [next] = await tx.select({ id: addresses.id }).from(addresses).where(live(customerId)).orderBy(desc(addresses.createdAt)).limit(1);
      if (next) await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, next.id));
    }
  });
}
