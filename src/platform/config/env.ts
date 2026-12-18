import 'server-only';
import path from 'node:path';
import { z } from 'zod';

/**
 * Variables d'environnement du serveur, validées au premier accès.
 *
 * - Lecture paresseuse (getEnv) : `next build` ne doit pas exiger les secrets de production.
 * - Règle impérative du cahier des charges : aucune simulation en production.
 *   Les adaptateurs « fake » sont refusés lorsque APP_ENV=production.
 * - Les paramètres MÉTIER (zones, tarifs, délais…) ne sont pas ici : ils sont gérés par
 *   l'administrateur dans le back-office (module settings).
 */

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === '' ? undefined : value))
  .optional();

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    /** URL publique complète, ex. https://www.exemple.ga — utilisée pour les liens e-mail/SMS et les callbacks. */
    APP_URL: z.url({ protocol: /^https?$/ }),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

    /** Secret applicatif (sessions, liens signés, codes de retrait). 32 caractères minimum. */
    APP_SECRET: z.string().min(32),
    /**
     * Secret partagé avec le reverse proxy (en-tête X-RSA-Proxy) : toute requête qui n'est pas passée par lui est
     * refusée (src/proxy.ts). Indispensable sous Docker Swarm, où le port publié est joignable depuis Internet.
     */
    PROXY_SHARED_SECRET: z.string().min(32).optional().or(z.literal('').transform(() => undefined)),
    /** Double authentification obligatoire pour le personnel (désactivable hors production seulement). */
    STAFF_MFA_REQUIRED: booleanString.default(true),

    DATABASE_URL: z.string().min(1).startsWith('postgres'),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    /**
     * Dossier des données du serveur : fichiers envoyés (stockage « Serveur ») et, hors production,
     * messages simulés. À sauvegarder avec la base de données. Ancien nom accepté : FAKE_DATA_DIR.
     */
    DATA_DIR: optionalString,

    /*
     * Services externes : à configurer dans le back-office (Paramètres › Intégrations).
     * Les variables ci-dessous ne servent plus que de valeurs de secours pour les anciennes installations.
     */
    STORAGE_DRIVER: z.enum(['gcs', 'fake']).default('fake'),
    GCS_PROJECT_ID: optionalString,
    GCS_PUBLIC_BUCKET: optionalString,
    GCS_PRIVATE_BUCKET: optionalString,
    GCS_CREDENTIALS_FILE: optionalString,
    FAKE_DATA_DIR: z.string().default('.data'),

    /** E-mail : SMTP générique (SendGrid, Brevo, Mailgun, serveur de l'hébergeur…). */
    EMAIL_DRIVER: z.enum(['smtp', 'fake']).default('fake'),
    SMTP_HOST: optionalString,
    SMTP_PORT: z.coerce.number().int().positive().optional(),
    SMTP_SECURE: booleanString.optional(),
    SMTP_USER: optionalString,
    SMTP_PASSWORD: optionalString,
    MAIL_FROM: optionalString,

    /** SMS (Twilio). */
    SMS_DRIVER: z.enum(['twilio', 'fake']).default('fake'),
    TWILIO_ACCOUNT_SID: optionalString,
    TWILIO_AUTH_TOKEN: optionalString,
    TWILIO_FROM: optionalString,

    /** Paiement Mobile Money (PawaPay). */
    PAYMENT_DRIVER: z.enum(['pawapay', 'fake']).default('fake'),
    PAWAPAY_BASE_URL: optionalString,
    PAWAPAY_API_TOKEN: optionalString,
  })
  .superRefine((env, ctx) => {
    const requireVars = (driver: string, names: (keyof typeof env)[]) => {
      for (const name of names) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: `${String(name)} est obligatoire lorsque ${driver} est utilisé`,
          });
        }
      }
    };

    if (env.STORAGE_DRIVER === 'gcs') {
      requireVars('STORAGE_DRIVER=gcs', ['GCS_PUBLIC_BUCKET', 'GCS_PRIVATE_BUCKET']);
    }
    if (env.EMAIL_DRIVER === 'smtp') {
      requireVars('EMAIL_DRIVER=smtp', ['SMTP_HOST', 'SMTP_PORT', 'MAIL_FROM']);
    }
    if (env.SMS_DRIVER === 'twilio') {
      requireVars('SMS_DRIVER=twilio', ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']);
    }
    if (env.PAYMENT_DRIVER === 'pawapay') {
      requireVars('PAYMENT_DRIVER=pawapay', ['PAWAPAY_BASE_URL', 'PAWAPAY_API_TOKEN']);
    }

    if (env.APP_ENV === 'production') {
      // Aucune simulation en production : un service non configuré y est simplement désactivé
      // (voir platform/integrations), jamais remplacé par un faux.
      if (!env.APP_URL.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['APP_URL'],
          message: 'APP_URL doit être en https en production',
        });
      }
      if (!env.STAFF_MFA_REQUIRED) {
        ctx.addIssue({
          code: 'custom',
          path: ['STAFF_MFA_REQUIRED'],
          message: 'La double authentification du personnel est obligatoire en production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Dossier des données du serveur (chemin absolu). */
export const dataDir = (env: Env = getEnv()) => path.resolve(env.DATA_DIR ?? env.FAKE_DATA_DIR);

export class InvalidEnvironmentError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Configuration d'environnement invalide :\n- ${issues.join('\n- ')}`);
    this.name = 'InvalidEnvironmentError';
  }
}

/** Valide un objet d'environnement. Exporté pour les tests. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new InvalidEnvironmentError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(racine)'} : ${issue.message}`),
    );
  }
  return result.data;
}

let cached: Env | undefined;

/** Environnement validé (mis en cache). Lève une erreur explicite si la configuration est invalide. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
