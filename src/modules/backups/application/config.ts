import 'server-only';
import { eq } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { getIntegration } from '@/platform/integrations';
import { decryptSecrets, encryptSecrets } from '@/platform/integrations/crypto';
import { integrationConfigs } from '@/platform/integrations/schema';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { TIME_PATTERN } from '../domain/schedule';

/*
 * Réglages des sauvegardes (Paramètres › Sauvegardes), enregistrés avec les autres services externes
 * (table integration_configs, code « backup ») : phrase de chiffrement et clé Google Cloud chiffrées
 * (AES-256-GCM), jamais réaffichées. Aucune variable d'environnement : tout se règle dans le back-office.
 */

const CODE = 'backup';
export const PASSPHRASE_MIN = 16;
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;

export type BackupDestination = 'local' | 'gcs';

export interface BackupConfig {
  enabled: boolean;
  /** Heure de Libreville, « HH:MM ». */
  time: string;
  /** Durée de conservation des copies sur le serveur, en jours. */
  keepDays: number;
  destination: BackupDestination;
  bucket: string | null;
  projectId: string | null;
  /** Clé propre aux sauvegardes ; null : celle du stockage des fichiers. */
  credentials: Record<string, unknown> | null;
  /** Copier aussi les fichiers des compartiments de stockage (photos, documents). */
  includeFiles: boolean;
  passphrase: string | null;
}

export const DEFAULT_BACKUP_CONFIG: BackupConfig = {
  enabled: false, time: '02:30', keepDays: 14, destination: 'local', bucket: null, projectId: null, credentials: null, includeFiles: true, passphrase: null,
};

type Row = typeof integrationConfigs.$inferSelect;

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function fromRow(row: Row | undefined): BackupConfig {
  if (!row) return DEFAULT_BACKUP_CONFIG;
  const s = row.settings;
  const secrets = decryptSecrets(row.secrets);
  let credentials: Record<string, unknown> | null = null;
  try {
    credentials = secrets.credentials ? (JSON.parse(secrets.credentials) as Record<string, unknown>) : null;
  } catch { /* clé illisible : celle du stockage */ }
  return {
    enabled: s.enabled === true,
    time: typeof s.time === 'string' && TIME_PATTERN.test(s.time) ? s.time : DEFAULT_BACKUP_CONFIG.time,
    keepDays: typeof s.keepDays === 'number' ? s.keepDays : DEFAULT_BACKUP_CONFIG.keepDays,
    destination: row.driver === 'gcs' ? 'gcs' : 'local',
    bucket: str(s.bucket),
    projectId: str(s.projectId),
    credentials,
    includeFiles: s.includeFiles !== false,
    passphrase: secrets.passphrase || null,
  };
}

const load = async () => (await getDb().select().from(integrationConfigs).where(eq(integrationConfigs.code, CODE)))[0];

/** Réglages effectifs (lus à chaque sauvegarde : un changement s'applique sans redémarrage). */
export const getBackupConfig = async (): Promise<BackupConfig> => fromRow(await load());

export interface BackupConfigView extends Omit<BackupConfig, 'credentials' | 'passphrase'> {
  hasPassphrase: boolean;
  hasCredentials: boolean;
  /** Le stockage des fichiers utilise Google Cloud : sa clé peut servir et ses fichiers peuvent être copiés. */
  storageOnGcs: boolean;
  updatedAt: Date | null;
}

export async function getBackupConfigView(actor: Actor): Promise<BackupConfigView> {
  requirePermission(actor, 'settings.read');
  const row = await load();
  const { credentials, passphrase, ...config } = fromRow(row);
  return { ...config, hasPassphrase: !!passphrase, hasCredentials: !!credentials, storageOnGcs: (await getIntegration('storage')).driver === 'gcs', updatedAt: row?.updatedAt ?? null };
}

export interface BackupConfigInput {
  enabled: boolean;
  time: string;
  keepDays: number;
  destination: string;
  bucket: string | null;
  projectId: string | null;
  /** Vide : conserver la clé enregistrée. */
  credentials: string | null;
  /** Effacer la clé propre aux sauvegardes (revenir à celle du stockage). */
  clearCredentials?: boolean;
  includeFiles: boolean;
  /** Vide : conserver la phrase enregistrée. */
  passphrase: string | null;
}

/**
 * Enregistre les réglages. Un secret laissé vide conserve la valeur enregistrée.
 * Le journal d'audit indique ce qui a changé, jamais les secrets.
 */
export async function saveBackupConfig(actor: Actor, input: BackupConfigInput): Promise<void> {
  requirePermission(actor, 'settings.manage');
  const fieldErrors: Record<string, string> = {};
  const destination = input.destination === 'gcs' ? 'gcs' : input.destination === 'local' ? 'local' : null;
  if (!destination) fieldErrors.destination = 'Choix invalide';
  if (!TIME_PATTERN.test(input.time)) fieldErrors.time = 'Heure au format HH:MM';
  if (!Number.isInteger(input.keepDays) || input.keepDays < 1 || input.keepDays > 365) fieldErrors.keepDays = 'Entre 1 et 365 jours';
  const bucket = input.bucket?.trim().replace(/^gs:\/\//, '').replace(/\/+$/, '') || null;
  const passphrase = input.passphrase?.trim() || null;
  if (passphrase && passphrase.length < PASSPHRASE_MIN) fieldErrors.passphrase = `${PASSPHRASE_MIN} caractères minimum`;
  const credentials = input.credentials?.trim() || null;
  if (credentials) {
    try {
      const parsed = JSON.parse(credentials) as Record<string, unknown>;
      if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') fieldErrors.credentials = 'Ce n’est pas une clé de compte de service (client_email, private_key)';
    } catch {
      fieldErrors.credentials = 'Contenu JSON invalide';
    }
  }

  await getDb().transaction(async (tx) => {
    const [previous] = await tx.select().from(integrationConfigs).where(eq(integrationConfigs.code, CODE)).for('update');
    const secrets = decryptSecrets(previous?.secrets);
    const before = fromRow(previous);
    if (passphrase) secrets.passphrase = passphrase;
    if (credentials) secrets.credentials = credentials;
    else if (input.clearCredentials) delete secrets.credentials;
    if (input.enabled && !secrets.passphrase) fieldErrors.passphrase = 'Obligatoire pour activer les sauvegardes';
    if (destination === 'gcs') {
      if (!bucket) fieldErrors.bucket = 'Obligatoire';
      else if (!BUCKET_PATTERN.test(bucket)) fieldErrors.bucket = 'Nom de compartiment invalide (minuscules, chiffres, - _ .)';
      if (!secrets.credentials && (await getIntegration('storage')).driver !== 'gcs') {
        fieldErrors.credentials = 'Obligatoire : le stockage des fichiers n’utilise pas Google Cloud, sa clé ne peut pas servir';
      }
    }
    if (Object.keys(fieldErrors).length) throw new AppError('VALIDATION_FAILED', 'Vérifiez les champs signalés.', { fieldErrors });

    const settings = {
      enabled: input.enabled, time: input.time, keepDays: input.keepDays, includeFiles: input.includeFiles,
      ...(bucket ? { bucket } : {}), ...(input.projectId?.trim() ? { projectId: input.projectId.trim() } : {}),
    };
    const values = {
      driver: destination!, settings, secrets: Object.keys(secrets).length ? encryptSecrets(secrets) : null,
      updatedBy: actor.userId ?? null, updatedAt: new Date(),
    };
    await tx.insert(integrationConfigs).values({ code: CODE, ...values }).onConflictDoUpdate({ target: integrationConfigs.code, set: values });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'backup.config_updated', entityType: 'backup', entityId: CODE,
      before: previous ? { destination: before.destination, ...previous.settings } : null,
      after: {
        destination, ...settings,
        passphraseChanged: !!passphrase && passphrase !== before.passphrase,
        credentialsChanged: !!credentials || (!!input.clearCredentials && !!before.credentials),
      },
    });
  });
}
