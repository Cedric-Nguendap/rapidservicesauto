import 'server-only';
import { eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { isDeliverable, notifyNow } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { checkToken, deriveToken } from '@/platform/security/derive';
import { sha256 } from '@/platform/security/tokens';
import { uuidv7 } from '@/platform/ids';
import { normalizePhone } from '@/platform/validation';
import { getAuth } from '../infra/auth';
import { users } from '../infra/schema';
import { consumePhoneCode, sendPhoneCode } from './phone-codes';
import { isTwoFactorEnabled } from './two-factor';
import { hashPassword, setPassword } from './users';

const INVALID = 'Identifiant ou mot de passe incorrect.';

function apiErrorCode(error: unknown): string | undefined {
  return (error as { body?: { code?: string } } | null)?.body?.code;
}

/** Connexion par e-mail ou téléphone. Renvoie `twoFactor: true` si un second facteur est attendu. */
export async function signIn(identifier: string, password: string): Promise<{ twoFactor: boolean; isStaff: boolean }> {
  const ip = await clientIp();
  await enforceRateLimit(`login-ip:${ip}`, 30, 900);
  await enforceRateLimit(`login:${sha256(identifier.toLowerCase())}`, 8, 900);

  const auth = getAuth({ askCode: await isTwoFactorEnabled() });
  const h = await headers();
  try {
    let result: { user?: { id: string } };
    if (identifier.includes('@')) {
      result = await auth.api.signInEmail({ body: { email: identifier.toLowerCase(), password }, headers: h });
    } else {
      const phoneNumber = normalizePhone(identifier);
      if (!phoneNumber) throw new AppError('UNAUTHENTICATED', INVALID);
      result = await auth.api.signInPhoneNumber({ body: { phoneNumber, password }, headers: h });
    }
    if ('twoFactorRedirect' in result) return { twoFactor: true, isStaff: true };
    const [user] = await getDb().select({ isStaff: users.isStaff }).from(users).where(eq(users.id, result.user!.id));
    return { twoFactor: false, isStaff: user?.isStaff ?? false };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (apiErrorCode(error) === 'ACCOUNT_DISABLED') throw new AppError('FORBIDDEN', 'Ce compte est désactivé. Contactez le garage.');
    if (apiErrorCode(error)) throw new AppError('UNAUTHENTICATED', INVALID);
    throw error;
  }
}

/** Second facteur : code de l'application d'authentification ou code de secours. */
export async function verifySecondFactor(code: string): Promise<void> {
  await enforceRateLimit(`2fa:${await clientIp()}`, 15, 900);
  const value = code.replace(/\s/g, '');
  const h = await headers();
  try {
    if (/^\d{6}$/.test(value)) await getAuth().api.verifyTOTP({ body: { code: value }, headers: h });
    else await getAuth().api.verifyBackupCode({ body: { code: value }, headers: h });
  } catch (error) {
    if (!apiErrorCode(error)) throw error;
    throw new AppError('VALIDATION_FAILED', 'Code incorrect ou expiré.', { fieldErrors: { code: 'Code incorrect ou expiré' } });
  }
}

export async function signOut(): Promise<void> {
  await getAuth().api.signOut({ headers: await headers() });
}

/** Demande de réinitialisation. La réponse est identique que le compte existe ou non. */
export async function requestPasswordReset(identifier: string): Promise<{ phone: string | null }> {
  await enforceRateLimit(`reset-ip:${await clientIp()}`, 10, 3600);
  if (identifier.includes('@')) {
    await enforceRateLimit(`reset:${sha256(identifier.toLowerCase())}`, 4, 3600);
    await getAuth().api.requestPasswordReset({ body: { email: identifier.toLowerCase() } });
    return { phone: null };
  }
  const phone = normalizePhone(identifier);
  if (!phone) throw new AppError('VALIDATION_FAILED', 'Indiquez un e-mail ou un numéro valide.', { fieldErrors: { identifier: 'E-mail ou téléphone invalide' } });
  const [user] = await getDb().select({ status: users.status }).from(users).where(eq(users.phoneNumber, phone));
  if (user?.status === 'active') await sendPhoneCode('reset', phone);
  return { phone };
}

export async function resetPasswordWithToken(token: string, newPassword: string): Promise<void> {
  try {
    await getAuth().api.resetPassword({ body: { token, newPassword } });
  } catch (error) {
    if (!apiErrorCode(error)) throw error;
    throw new AppError('PRECONDITION_FAILED', 'Ce lien est expiré ou déjà utilisé. Demandez-en un nouveau.');
  }
}

export async function resetPasswordWithPhone(phone: string, code: string, newPassword: string): Promise<void> {
  await consumePhoneCode('reset', phone, code);
  const passwordHash = await hashPassword(newPassword);
  await getDb().transaction(async (tx) => {
    const [user] = await tx.update(users).set({ phoneNumberVerified: true }).where(eq(users.phoneNumber, phone)).returning({ id: users.id });
    if (!user) throw new AppError('NOT_FOUND', 'Compte introuvable.');
    await setPassword(tx, user.id, passwordHash);
    await recordAudit(tx, { actor: { type: 'user', userId: user.id }, action: 'user.password_reset', entityType: 'user', entityId: user.id });
  });
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  await enforceRateLimit(`password:${userId}`, 6, 900);
  try {
    await getAuth().api.changePassword({ body: { currentPassword, newPassword, revokeOtherSessions: true }, headers: await headers() });
  } catch (error) {
    if (!apiErrorCode(error)) throw error;
    throw new AppError('VALIDATION_FAILED', 'Mot de passe actuel incorrect.', { fieldErrors: { currentPassword: 'Mot de passe incorrect' } });
  }
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  if (user) {
    await notifyNow({ event: 'account.security_alert', to: { email: user.email }, data: { name: user.name, detail: 'Votre mot de passe vient d’être modifié.' }, dedupeKey: uuidv7() });
  }
}

/** Lien de confirmation d'e-mail signé (sans état) : lié à l'utilisateur ET à l'adresse. */
export async function sendEmailVerification(userId: string): Promise<void> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!user || user.emailVerified || !isDeliverable(user.email)) return;
  await enforceRateLimit(`verify-email:${userId}`, 4, 3600);
  const token = deriveToken('verify-email', `${user.id}:${user.email}`);
  await notifyNow({
    event: 'account.verify_email',
    to: { email: user.email },
    data: { name: user.name, url: `${getEnv().APP_URL}/verifier-email?u=${user.id}&t=${token}` },
    dedupeKey: uuidv7(),
  });
}

export async function confirmEmail(userId: string, token: string): Promise<boolean> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!user || !checkToken('verify-email', `${user.id}:${user.email}`, token)) return false;
  await getDb().update(users).set({ emailVerified: true }).where(eq(users.id, userId));
  return true;
}

export async function confirmPhone(userId: string, code: string): Promise<string> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!user?.phoneNumber) throw new AppError('PRECONDITION_FAILED', 'Aucun numéro à vérifier.');
  await consumePhoneCode('verify', user.phoneNumber, code);
  await getDb().update(users).set({ phoneNumberVerified: true }).where(eq(users.id, userId));
  return user.phoneNumber;
}

/** Prépare la double authentification : renvoie l'URI à scanner et les codes de secours (affichés une fois). */
export async function startTwoFactorSetup(password: string): Promise<{ uri: string; backupCodes: string[] }> {
  if (!(await isTwoFactorEnabled())) throw new AppError('PRECONDITION_FAILED', 'La double authentification est désactivée par l’administrateur.');
  await enforceRateLimit(`2fa-setup:${await clientIp()}`, 10, 900);
  try {
    const result = await getAuth().api.enableTwoFactor({ body: { password }, headers: await headers() });
    if (!('totpURI' in result)) throw new AppError('INTERNAL', 'Activation impossible.');
    return { uri: result.totpURI, backupCodes: result.backupCodes };
  } catch (error) {
    if (!apiErrorCode(error)) throw error;
    throw new AppError('VALIDATION_FAILED', 'Mot de passe incorrect.', { fieldErrors: { password: 'Mot de passe incorrect' } });
  }
}
