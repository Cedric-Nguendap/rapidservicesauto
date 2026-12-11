import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { notifyNow } from '@/modules/notifications';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { numericCode, safeEqual, sha256 } from '@/platform/security/tokens';
import { uuidv7 } from '@/platform/ids';
import { phoneCodes } from '../infra/schema';

export type PhoneCodePurpose = 'verify' | 'reset' | 'order-tracking';

const TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const hash = (purpose: string, phone: string, code: string) => sha256(`${purpose}:${phone}:${code}`);

/** Envoie un code à 6 chiffres. Le coût des SMS est protégé par une limite par numéro. */
export async function sendPhoneCode(purpose: PhoneCodePurpose, phone: string): Promise<void> {
  await enforceRateLimit(`sms:${phone}`, 5, 3600);
  const code = numericCode(6);
  const values = { codeHash: hash(purpose, phone, code), attempts: 0, expiresAt: new Date(Date.now() + TTL_MS) };
  await getDb()
    .insert(phoneCodes)
    .values({ purpose, phone, ...values })
    .onConflictDoUpdate({ target: [phoneCodes.purpose, phoneCodes.phone], set: values });
  await notifyNow({
    event: purpose === 'reset' ? 'account.password_reset' : 'account.phone_code',
    to: { phone },
    data: { code },
    dedupeKey: uuidv7(),
  });
}

/** Vérifie et consomme un code. Cinq essais au maximum, comptés avant la comparaison. */
export async function consumePhoneCode(purpose: PhoneCodePurpose, phone: string, code: string): Promise<void> {
  const db = getDb();
  const key = and(eq(phoneCodes.purpose, purpose), eq(phoneCodes.phone, phone));
  const [row] = await db.update(phoneCodes).set({ attempts: sql`${phoneCodes.attempts} + 1` }).where(key).returning();
  const valid =
    row && row.expiresAt > new Date() && row.attempts <= MAX_ATTEMPTS && safeEqual(row.codeHash, hash(purpose, phone, code.trim()));
  if (!valid) {
    throw new AppError('VALIDATION_FAILED', 'Code incorrect ou expiré.', { fieldErrors: { code: 'Code incorrect ou expiré' } });
  }
  await db.delete(phoneCodes).where(key);
}
