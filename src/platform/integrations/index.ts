import 'server-only';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { decryptSecrets, encryptSecrets } from './crypto';
import { INTEGRATIONS, isSecretField, PAWAPAY_URLS, type IntegrationCode } from './definitions';
import { integrationConfigs } from './schema';

export { INTEGRATIONS, INTEGRATION_CODES, isIntegrationCode, type IntegrationCode } from './definitions';

/** Service externe non configuré (production) : l'opération ne peut pas aboutir. */
export class IntegrationDisabledError extends AppError {
  constructor(message: string) {
    super('PRECONDITION_FAILED', message);
    this.name = 'IntegrationDisabledError';
  }
}

/* ---------- Configurations résolues, utilisées par les adaptateurs ---------- */

export type StorageConfig =
  | { driver: 'local' }
  | { driver: 'gcs'; projectId?: string; publicBucket: string; privateBucket: string; credentials?: Record<string, unknown>; keyFilename?: string };
/**
 * `simulation` : service non configuré hors production (messages écrits dans le dossier local, paiements simulés).
 * `off` : service non configuré en production (aucune simulation en production).
 */
export type EmailConfig = { driver: 'off' | 'simulation' } | { driver: 'smtp'; host: string; port: number; secure: boolean; user?: string; password?: string; from: string };
export type SmsConfig = { driver: 'off' | 'simulation' } | { driver: 'twilio'; accountSid: string; authToken: string; from: string };
export type WhatsAppConfig = { driver: 'off' | 'simulation' } | { driver: 'nufisend'; apiKey: string; webhookId?: string; webhookSecret?: string };
export type PaymentConfig = { driver: 'off' | 'simulation' } | { driver: 'pawapay'; baseUrl: string; token: string };

interface ResolvedMap {
  storage: StorageConfig;
  email: EmailConfig;
  sms: SmsConfig;
  whatsapp: WhatsAppConfig;
  payment: PaymentConfig;
}

type Row = typeof integrationConfigs.$inferSelect;
type Values = Record<string, string | number | boolean | undefined>;

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const notConfigured = () => (getEnv().APP_ENV === 'production' ? 'off' : 'simulation') as 'off' | 'simulation';

function fromRow(code: IntegrationCode, row: Row): ResolvedMap[IntegrationCode] {
  const v: Values = { ...row.settings, ...decryptSecrets(row.secrets) };
  switch (code) {
    case 'storage': {
      const publicBucket = str(v.publicBucket);
      const privateBucket = str(v.privateBucket);
      if (row.driver !== 'gcs' || !publicBucket || !privateBucket) return { driver: 'local' };
      let credentials: Record<string, unknown> | undefined;
      try {
        credentials = str(v.credentials) ? (JSON.parse(String(v.credentials)) as Record<string, unknown>) : undefined;
      } catch { /* clé illisible : identifiants par défaut de la machine */ }
      return { driver: 'gcs', projectId: str(v.projectId), publicBucket, privateBucket, credentials };
    }
    case 'email': {
      const host = str(v.host);
      const from = str(v.from);
      if (row.driver !== 'smtp' || !host || !from || !Number(v.port)) return { driver: notConfigured() };
      return { driver: 'smtp', host, port: Number(v.port), secure: v.secure === true, user: str(v.user), password: str(v.password), from };
    }
    case 'sms': {
      const [accountSid, authToken, from] = [str(v.accountSid), str(v.authToken), str(v.from)];
      if (row.driver !== 'twilio' || !accountSid || !authToken || !from) return { driver: notConfigured() };
      return { driver: 'twilio', accountSid, authToken, from };
    }
    case 'whatsapp': {
      const apiKey = str(v.apiKey);
      if (row.driver !== 'nufisend' || !apiKey) return { driver: notConfigured() };
      return { driver: 'nufisend', apiKey, webhookId: str(v.webhookId), webhookSecret: str(v.webhookSecret) };
    }
    case 'payment': {
      const token = str(v.apiToken);
      if (row.driver !== 'pawapay' || !token) return { driver: notConfigured() };
      return { driver: 'pawapay', baseUrl: v.environment === 'production' ? PAWAPAY_URLS.production : PAWAPAY_URLS.sandbox, token };
    }
  }
}

/** Valeurs de secours lues dans l'environnement (anciennes installations) quand rien n'est saisi dans le back-office. */
function fromEnv(code: IntegrationCode): ResolvedMap[IntegrationCode] {
  const env = getEnv();
  switch (code) {
    case 'storage':
      return env.STORAGE_DRIVER === 'gcs' && env.GCS_PUBLIC_BUCKET && env.GCS_PRIVATE_BUCKET
        ? { driver: 'gcs', projectId: env.GCS_PROJECT_ID, publicBucket: env.GCS_PUBLIC_BUCKET, privateBucket: env.GCS_PRIVATE_BUCKET, keyFilename: env.GCS_CREDENTIALS_FILE }
        : { driver: 'local' };
    case 'email':
      return env.EMAIL_DRIVER === 'smtp' && env.SMTP_HOST && env.SMTP_PORT && env.MAIL_FROM
        ? { driver: 'smtp', host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE ?? false, user: env.SMTP_USER, password: env.SMTP_PASSWORD, from: env.MAIL_FROM }
        : { driver: notConfigured() };
    case 'sms':
      return env.SMS_DRIVER === 'twilio' && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM
        ? { driver: 'twilio', accountSid: env.TWILIO_ACCOUNT_SID, authToken: env.TWILIO_AUTH_TOKEN, from: env.TWILIO_FROM }
        : { driver: notConfigured() };
    case 'whatsapp':
      return { driver: notConfigured() };
    case 'payment':
      return env.PAYMENT_DRIVER === 'pawapay' && env.PAWAPAY_BASE_URL && env.PAWAPAY_API_TOKEN
        ? { driver: 'pawapay', baseUrl: env.PAWAPAY_BASE_URL, token: env.PAWAPAY_API_TOKEN }
        : { driver: notConfigured() };
  }
}

/* ---------- Cache (le web et le worker relisent la base au plus toutes les 15 s) ---------- */

const TTL_MS = 15_000;
const globalState = globalThis as unknown as { __rsaIntegrations?: Map<IntegrationCode, { at: number; value: Promise<unknown> }> };
const cache = () => (globalState.__rsaIntegrations ??= new Map());

/** Configuration effective d'un service : back-office d'abord, environnement ensuite. */
export function getIntegration<C extends IntegrationCode>(code: C): Promise<ResolvedMap[C]> {
  const hit = cache().get(code);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<ResolvedMap[C]>;
  const value = getDb().select().from(integrationConfigs).where(eq(integrationConfigs.code, code))
    .then(([row]) => (row ? fromRow(code, row) : fromEnv(code)) as ResolvedMap[C]);
  cache().set(code, { at: Date.now(), value });
  value.catch(() => cache().delete(code));
  return value;
}

export function invalidateIntegrations(): void {
  cache().clear();
}

/** Ajoute des secrets obtenus du fournisseur lui-même (ex. signature de ses webhooks) à une configuration enregistrée. */
export async function storeIntegrationSecrets(code: IntegrationCode, values: Record<string, string>): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(integrationConfigs).where(eq(integrationConfigs.code, code)).for('update');
    if (row) await tx.update(integrationConfigs).set({ secrets: encryptSecrets({ ...decryptSecrets(row.secrets), ...values }) }).where(eq(integrationConfigs.code, code));
  });
  invalidateIntegrations();
}

/* ---------- Écran d'administration ---------- */

function envSecrets(config: ResolvedMap[IntegrationCode]): Record<string, string> {
  switch (config.driver) {
    case 'gcs': {
      if (config.credentials) return { credentials: JSON.stringify(config.credentials) };
      try {
        return config.keyFilename ? { credentials: readFileSync(config.keyFilename, 'utf8') } : {};
      } catch {
        return {};
      }
    }
    case 'smtp': return config.password ? { password: config.password } : {};
    case 'twilio': return { authToken: config.authToken };
    case 'pawapay': return { apiToken: config.token };
    default: return {};
  }
}

function envSettings(config: ResolvedMap[IntegrationCode]): Record<string, string | number | boolean> {
  const pick = (values: Record<string, string | number | boolean | undefined>) =>
    Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as Record<string, string | number | boolean>;
  switch (config.driver) {
    case 'gcs': return pick({ projectId: config.projectId, publicBucket: config.publicBucket, privateBucket: config.privateBucket });
    case 'smtp': return pick({ host: config.host, port: config.port, secure: config.secure, user: config.user, from: config.from });
    case 'twilio': return pick({ accountSid: config.accountSid, from: config.from });
    case 'pawapay': return { environment: config.baseUrl === PAWAPAY_URLS.production ? 'production' : 'sandbox' };
    default: return {};
  }
}

export interface IntegrationView {
  code: IntegrationCode;
  driver: string;
  /** Pilote réellement utilisé (« simulation », « off »…). */
  effective: string;
  source: 'back-office' | 'environnement' | 'défaut';
  settings: Record<string, string | number | boolean>;
  /** Noms des champs secrets déjà enregistrés (les valeurs ne quittent jamais le serveur). */
  storedSecrets: string[];
  updatedAt: Date | null;
}

export async function listIntegrations(): Promise<IntegrationView[]> {
  const rows = new Map((await getDb().select().from(integrationConfigs)).map((r) => [r.code, r]));
  return Promise.all((Object.keys(INTEGRATIONS) as IntegrationCode[]).map(async (code) => {
    const row = rows.get(code);
    const effective = (await getIntegration(code)).driver;
    if (row) {
      return {
        code, driver: row.driver, effective, source: 'back-office' as const, settings: row.settings,
        storedSecrets: Object.entries(decryptSecrets(row.secrets)).filter(([, v]) => !!v).map(([k]) => k), updatedAt: row.updatedAt,
      };
    }
    const fallback = fromEnv(code);
    const fromEnvironment = !['local', 'off', 'simulation'].includes(fallback.driver);
    return {
      code, driver: fromEnvironment ? fallback.driver : INTEGRATIONS[code].defaultDriver, effective,
      source: fromEnvironment ? ('environnement' as const) : ('défaut' as const),
      // Valeurs non secrètes reprises de l'environnement pour pré-remplir le formulaire.
      settings: fromEnvironment ? envSettings(fallback) : {}, storedSecrets: [], updatedAt: null,
    };
  }));
}

/**
 * Enregistre la configuration d'un service. Un champ secret laissé vide conserve la valeur enregistrée.
 * Le journal d'audit indique les champs modifiés, jamais les valeurs secrètes.
 */
export async function saveIntegration(code: IntegrationCode, input: { driver: string; values: Values }, actor: AuditActor): Promise<void> {
  const definition = INTEGRATIONS[code];
  const driver = definition.drivers.find((d) => d.code === input.driver);
  if (!driver) throw new AppError('VALIDATION_FAILED', 'Choix invalide.');

  await getDb().transaction(async (tx) => {
    const [previous] = await tx.select().from(integrationConfigs).where(eq(integrationConfigs.code, code)).for('update');
    // Première saisie : les secrets déjà présents dans l'environnement sont repris (« laisser vide pour conserver »).
    const previousSecrets = previous ? decryptSecrets(previous.secrets) : envSecrets(fromEnv(code));
    const settings: Record<string, string | number | boolean> = { ...(previous?.settings ?? {}) };
    const secrets: Record<string, string> = { ...previousSecrets };
    const fieldErrors: Record<string, string> = {};

    for (const field of driver.fields) {
      const raw = input.values[field.name];
      if (isSecretField(field)) {
        const text = typeof raw === 'string' ? raw.trim() : '';
        if (text) {
          if (field.type === 'secret-textarea') {
            try {
              JSON.parse(text);
            } catch {
              fieldErrors[field.name] = 'Contenu JSON invalide';
            }
          }
          secrets[field.name] = text;
        }
        if (field.required && !secrets[field.name]) fieldErrors[field.name] = 'Obligatoire';
        continue;
      }
      if (field.type === 'switch') {
        settings[field.name] = raw === true || raw === 'on';
        continue;
      }
      const text = typeof raw === 'string' ? raw.trim() : raw === undefined ? '' : String(raw);
      if (field.type === 'number' && text) {
        const n = Number(text);
        if (!Number.isInteger(n) || n <= 0 || n > 65_535) fieldErrors[field.name] = 'Nombre invalide';
        else settings[field.name] = n;
      } else if (field.type === 'select' && text && !field.options?.some((o) => o.value === text)) {
        fieldErrors[field.name] = 'Choix invalide';
      } else if (text) {
        settings[field.name] = text;
      } else {
        delete settings[field.name];
      }
      if (field.required && !text) fieldErrors[field.name] = 'Obligatoire';
    }
    if (Object.keys(fieldErrors).length) throw new AppError('VALIDATION_FAILED', 'Vérifiez les champs signalés.', { fieldErrors });

    const values = { driver: input.driver, settings, secrets: Object.keys(secrets).length ? encryptSecrets(secrets) : null, updatedBy: actor.type === 'user' ? actor.userId : null, updatedAt: new Date() };
    await tx.insert(integrationConfigs).values({ code, ...values }).onConflictDoUpdate({ target: integrationConfigs.code, set: values });
    await recordAudit(tx, {
      actor, action: 'integration.updated', entityType: 'integration', entityId: code,
      before: previous ? { driver: previous.driver, settings: previous.settings } : null,
      after: { driver: input.driver, settings, secretsChanged: Object.keys(secrets).filter((k) => secrets[k] !== previousSecrets[k]) },
    });
  });
  invalidateIntegrations();
}
