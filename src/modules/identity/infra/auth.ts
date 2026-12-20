import 'server-only';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { phoneNumber, twoFactor } from 'better-auth/plugins';
import { eq, sql } from 'drizzle-orm';
import { notifyNow } from '@/modules/notifications';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { logger } from '@/platform/logger';
import { sha256 } from '@/platform/security/tokens';
import { accounts, sessions, twoFactors, users, verifications } from './schema';

export const MIN_PASSWORD_LENGTH = 10;

/**
 * Better Auth est utilisé uniquement côté serveur, depuis les cas d'usage du module.
 * Aucune route HTTP `/api/auth` n'est exposée : moins de surface d'attaque, et la limitation
 * de débit est celle de la plateforme.
 *
 * `askCode: false` : instance de connexion qui ne demande pas le second facteur (double authentification hors service).
 */
function createAuth(askCode: boolean) {
  const env = getEnv();
  const secondFactor = twoFactor({ issuer: 'Rapide Services Auto' });
  return betterAuth({
    appName: 'Rapide Services Auto',
    baseURL: env.APP_URL,
    secret: env.APP_SECRET,
    database: drizzleAdapter(getDb(), {
      provider: 'pg',
      schema: { user: users, session: sessions, account: accounts, verification: verifications, twoFactor: twoFactors },
    }),
    advanced: {
      cookiePrefix: 'rsa',
      useSecureCookies: env.APP_URL.startsWith('https://'),
      database: { generateId: () => uuidv7() },
    },
    telemetry: { enabled: false },
    rateLimit: { enabled: false },
    logger: { level: 'error', log: (level, message) => logger[level === 'error' ? 'error' : 'info'](`auth : ${message}`) },
    user: {
      additionalFields: {
        isStaff: { type: 'boolean', input: false, defaultValue: false },
        status: { type: 'string', input: false, defaultValue: 'active' },
      },
    },
    session: { expiresIn: 30 * 24 * 3600, updateAge: 24 * 3600 },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const invited = (user as unknown as { status?: string }).status === 'invited';
        await notifyNow({
          event: invited ? 'staff.invited' : 'account.password_reset',
          to: { email: user.email },
          data: { name: user.name, url: `${env.APP_URL}/reinitialiser?token=${token}` },
          dedupeKey: sha256(token),
        });
      },
      onPasswordReset: async ({ user }) => {
        // Le lien reçu par e-mail prouve la possession de l'adresse et active un compte invité.
        await getDb()
          .update(users)
          .set({ emailVerified: true, status: sql`case when ${users.status} = 'invited' then 'active' else ${users.status} end` })
          .where(eq(users.id, user.id));
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [user] = await getDb().select({ status: users.status }).from(users).where(eq(users.id, session.userId));
            if (user?.status !== 'active') {
              throw new APIError('FORBIDDEN', { message: 'Compte désactivé', code: 'ACCOUNT_DISABLED' });
            }
            await getDb().update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, session.userId));
          },
        },
      },
    },
    plugins: [
      // Seule la connexion par téléphone + mot de passe est utilisée ; les codes SMS sont gérés par phone-codes.ts.
      phoneNumber({ sendOTP: () => { throw new Error('Non utilisé'); } }),
      // Le crochet posé après la connexion est ce qui exige le code.
      askCode ? secondFactor : ({ ...secondFactor, hooks: { after: [] } } as unknown as typeof secondFactor),
      nextCookies(),
    ],
  });
}

const instances = new Map<boolean, ReturnType<typeof createAuth>>();
export function getAuth({ askCode = true } = {}): ReturnType<typeof createAuth> {
  const instance = instances.get(askCode) ?? createAuth(askCode);
  instances.set(askCode, instance);
  return instance;
}
