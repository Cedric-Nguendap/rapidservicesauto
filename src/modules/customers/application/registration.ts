import 'server-only';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { createUser, hashPassword, sendPhoneCode } from '@/modules/identity';
import { notify } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { customers } from '../infra/schema';
import { recordConsents } from './consents';

export interface RegistrationInput {
  name: string;
  phone: string;
  email: string | null;
  password: string;
  marketing: boolean;
}

/** Inscription d'un client : compte, fiche client et consentements dans une seule transaction. */
export async function registerCustomer(input: RegistrationInput): Promise<{ customerId: string; userId: string }> {
  const passwordHash = await hashPassword(input.password);
  const result = await getDb().transaction(async (tx) => {
    const userId = await createUser(tx, { name: input.name, email: input.email, phone: input.phone, passwordHash });
    const [customer] = await tx
      .insert(customers)
      .values({ userId, name: input.name, email: input.email, phone: input.phone, source: 'web' })
      .returning({ id: customers.id });
    await recordConsents(tx, customer!.id, { terms: true, privacy: true, marketing_email: input.marketing, marketing_sms: input.marketing }, 'inscription');
    await recordAudit(tx, { actor: { type: 'user', userId }, action: 'customer.registered', entityType: 'customer', entityId: customer!.id });
    await notify(tx, {
      event: 'account.created', to: { email: input.email, customerId: customer!.id },
      data: { name: input.name, url: `${getEnv().APP_URL}/compte/vehicules` }, dedupeKey: customer!.id,
    });
    return { customerId: customer!.id, userId };
  });
  await sendPhoneCode('verify', input.phone);
  return result;
}

/** Fiche client du compte connecté ; créée à la demande (ex. membre du personnel qui achète). */
export async function getOrCreateCustomerForUser(user: { id: string; name: string; email: string; phone: string | null }) {
  const db = getDb();
  const [existing] = await db.select().from(customers).where(eq(customers.userId, user.id));
  if (existing) return existing;
  const email = user.email.endsWith('.invalid') ? null : user.email;
  await db.insert(customers).values({ userId: user.id, name: user.name, email, phone: user.phone }).onConflictDoNothing();
  const [created] = await db.select().from(customers).where(eq(customers.userId, user.id));
  return created!;
}

/**
 * Après vérification du téléphone, rattache les fiches « comptoir » ou « invité » portant le même numéro.
 * La fusion des données est faite par `mergeCustomers`, appelée par l'application.
 */
export async function findMergeableCustomers(phone: string) {
  return getDb()
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.phone, phone), isNull(customers.userId), isNull(customers.anonymizedAt)))
    .orderBy(desc(customers.createdAt));
}
