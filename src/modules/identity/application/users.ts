import 'server-only';
import { eq, or } from 'drizzle-orm';
import type { Transaction } from '@/platform/db/client';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { getAuth } from '../infra/auth';
import { accounts, sessions, twoFactors, users } from '../infra/schema';

export const technicalEmail = (userId: string) => `${userId}@compte.invalid`;

export async function hashPassword(password: string): Promise<string> {
  return (await getAuth().$context).password.hash(password);
}

/** Crée un compte et son mot de passe dans la transaction de l'appelant. */
export async function createUser(
  tx: Transaction,
  input: {
    name: string;
    email?: string | null;
    phone?: string | null;
    passwordHash: string;
    isStaff?: boolean;
    status?: 'active' | 'invited';
    jobTitle?: string | null;
  },
): Promise<string> {
  const matches = [input.email && eq(users.email, input.email), input.phone && eq(users.phoneNumber, input.phone)].filter((m) => !!m);
  const [existing] = await tx.select({ email: users.email }).from(users).where(or(...matches));
  if (existing) {
    const field = existing.email === input.email ? 'email' : 'phone';
    throw new AppError('CONFLICT', 'Un compte existe déjà avec ces coordonnées. Connectez-vous ou réinitialisez votre mot de passe.', {
      fieldErrors: { [field]: 'Déjà utilisé par un compte' },
    });
  }
  const userId = uuidv7();
  await tx.insert(users).values({
    id: userId,
    name: input.name,
    email: input.email ?? technicalEmail(userId),
    phoneNumber: input.phone ?? null,
    isStaff: input.isStaff ?? false,
    status: input.status ?? 'active',
    jobTitle: input.jobTitle ?? null,
  });
  await tx.insert(accounts).values({ accountId: userId, providerId: 'credential', userId, password: input.passwordHash });
  return userId;
}

export async function setPassword(tx: Transaction, userId: string, passwordHash: string): Promise<void> {
  await tx.update(accounts).set({ password: passwordHash }).where(eq(accounts.userId, userId));
  await tx.delete(sessions).where(eq(sessions.userId, userId));
}

export async function updateUserProfile(
  tx: Transaction,
  userId: string,
  input: { name: string; email: string | null; phone: string | null },
): Promise<{ emailChanged: boolean; phoneChanged: boolean }> {
  const [current] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
  if (!current) throw new AppError('NOT_FOUND', 'Compte introuvable.');
  const email = input.email ?? technicalEmail(userId);
  const emailChanged = email !== current.email;
  const phoneChanged = input.phone !== current.phoneNumber;
  if (!input.email && !input.phone) {
    throw new AppError('VALIDATION_FAILED', 'Indiquez un téléphone ou un e-mail.', { fieldErrors: { phone: 'Téléphone ou e-mail obligatoire' } });
  }
  for (const [changed, column, value, field] of [
    [emailChanged, users.email, email, 'email'],
    [phoneChanged && !!input.phone, users.phoneNumber, input.phone ?? '', 'phone'],
  ] as const) {
    if (!changed) continue;
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(column, value));
    if (taken) throw new AppError('CONFLICT', 'Coordonnée déjà utilisée par un autre compte.', { fieldErrors: { [field]: 'Déjà utilisé' } });
  }
  await tx
    .update(users)
    .set({
      name: input.name,
      email,
      phoneNumber: input.phone,
      ...(emailChanged ? { emailVerified: false } : {}),
      ...(phoneChanged ? { phoneNumberVerified: false } : {}),
    })
    .where(eq(users.id, userId));
  return { emailChanged, phoneChanged };
}

/** Anonymise le compte : l'historique commercial est conservé sans donnée personnelle (§23-15). */
export async function anonymizeUser(tx: Transaction, userId: string): Promise<void> {
  await tx.delete(sessions).where(eq(sessions.userId, userId));
  await tx.delete(accounts).where(eq(accounts.userId, userId));
  await tx.delete(twoFactors).where(eq(twoFactors.userId, userId));
  await tx
    .update(users)
    .set({ name: 'Compte supprimé', email: technicalEmail(userId), phoneNumber: null, image: null, status: 'anonymized', emailVerified: false, phoneNumberVerified: false, twoFactorEnabled: false })
    .where(eq(users.id, userId));
}

export async function getUser(userId: string) {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  return user ?? null;
}
