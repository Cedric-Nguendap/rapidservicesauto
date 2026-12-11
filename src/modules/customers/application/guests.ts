import 'server-only';
import type { Transaction } from '@/platform/db/client';
import { customers } from '../infra/schema';

/** Fiche d'un client qui commande sans compte. Elle pourra être rapprochée d'un compte plus tard. */
export async function createWebCustomer(tx: Transaction, input: { name: string; phone: string; email: string | null }): Promise<string> {
  const [row] = await tx.insert(customers).values({ ...input, source: 'web' }).returning({ id: customers.id });
  return row!.id;
}
