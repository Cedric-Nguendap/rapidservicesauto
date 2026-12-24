import 'server-only';
import { eq } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError, err, ok, type Result } from '@/platform/errors';
import { settingsRegistry, type SettingKey, type SettingValue } from './registry';
import { siteSettings } from './schema';

export { settingsRegistry, isSettingKey, type SettingKey, type SettingValue } from './registry';

export type SettingStatus = 'configured' | 'default' | 'missing';

export interface SettingView<K extends SettingKey = SettingKey> {
  key: K;
  label: string;
  description: string;
  group: string;
  status: SettingStatus;
  value: SettingValue<K> | null;
}

/**
 * Valeur effective d'un paramètre : valeur saisie par l'admin, sinon valeur par défaut neutre,
 * sinon `null` (paramètre métier non renseigné — l'appelant doit gérer ce cas explicitement).
 */
export async function getSetting<K extends SettingKey>(
  key: K,
  executor: Executor = getDb(),
): Promise<SettingValue<K> | null> {
  const definition = settingsRegistry[key];
  const [row] = await executor
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, key));

  if (row) {
    const parsed = definition.schema.safeParse(row.value);
    if (parsed.success) return parsed.data as SettingValue<K>;
    // Valeur stockée devenue invalide (ex. règle durcie) : on ne l'utilise pas.
  }
  return 'default' in definition ? (definition.default as SettingValue<K>) : null;
}

/**
 * Taux de TVA à appliquer maintenant, en points de base (1800 = 18 %), ou `null` quand la TVA est désactivée.
 * Les prix saisis sont hors taxes : ce taux s'ajoute aux totaux des nouveaux documents.
 */
export async function getVatRateBps(executor: Executor = getDb()): Promise<number | null> {
  if ((await getSetting('billing.vat_enabled', executor)) !== true) return null;
  const rate = await getSetting('billing.vat_rate', executor);
  return rate ? rate * 100 : null;
}

/** Liste complète pour l'écran « Paramètres » du back-office, avec l'état de chaque clé. */
export async function listSettings(executor: Executor = getDb()): Promise<SettingView[]> {
  const rows = await executor.select().from(siteSettings);
  const stored = new Map(rows.map((row) => [row.key, row.value]));

  return (Object.keys(settingsRegistry) as SettingKey[]).map((key) => {
    const definition = settingsRegistry[key];
    const raw = stored.get(key);
    const parsed = raw === undefined ? undefined : definition.schema.safeParse(raw);
    const hasDefault = 'default' in definition;

    let status: SettingStatus;
    let value: unknown;
    if (parsed?.success) {
      status = 'configured';
      value = parsed.data;
    } else if (hasDefault) {
      status = 'default';
      value = definition.default;
    } else {
      status = 'missing';
      value = null;
    }

    return {
      key,
      label: definition.label,
      description: definition.description,
      group: definition.group,
      status,
      value: value as SettingValue<typeof key> | null,
    };
  });
}

/**
 * Enregistre un paramètre après validation, dans une transaction, avec une entrée d'audit
 * (avant/après). Le contrôle des droits (permission settings.update) est fait par l'appelant,
 * qui dispose de la session (module identity, lot 1.2).
 */
export async function updateSetting<K extends SettingKey>(
  key: K,
  input: unknown,
  actor: AuditActor,
): Promise<Result<SettingValue<K>>> {
  const definition = settingsRegistry[key];
  const parsed = definition.schema.safeParse(input);
  if (!parsed.success) {
    return err(
      new AppError('VALIDATION_FAILED', 'Valeur invalide pour ce paramètre.', {
        key,
        issues: parsed.error.issues.map((issue) => issue.message),
      }),
    );
  }

  const value = parsed.data as SettingValue<K>;
  const updatedBy = actor.type === 'user' ? actor.userId : null;

  await getDb().transaction(async (tx) => {
    const [previous] = await tx
      .select({ value: siteSettings.value })
      .from(siteSettings)
      .where(eq(siteSettings.key, key))
      .for('update');

    await tx
      .insert(siteSettings)
      .values({ key, value, updatedBy, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: siteSettings.key,
        set: { value, updatedBy, updatedAt: new Date() },
      });

    await recordAudit(tx, {
      actor,
      action: 'setting.updated',
      entityType: 'site_setting',
      entityId: key,
      before: previous?.value ?? null,
      after: value,
    });
  });

  return ok(value);
}
