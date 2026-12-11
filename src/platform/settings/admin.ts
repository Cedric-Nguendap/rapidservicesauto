import 'server-only';
import { eq } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { isSettingKey, settingsRegistry, type SettingDefinition, type SettingKey } from './registry';
import { siteSettings } from './schema';
import { updateSetting } from './index';

/**
 * Enregistre un groupe de paramètres saisis dans le back-office.
 * Toutes les valeurs sont validées avant la première écriture ; une valeur vide efface le paramètre.
 */
export async function saveSettings(actor: Actor, values: Record<string, unknown>): Promise<void> {
  requirePermission(actor, 'settings.manage');
  const entries = Object.entries(values).filter((e): e is [SettingKey, unknown] => isSettingKey(e[0]));

  const fieldErrors: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    const parsed = settingsRegistry[key].schema.safeParse(value);
    if (!parsed.success) fieldErrors[key] = parsed.error.issues[0]?.message ?? 'Valeur invalide';
  }
  if (Object.keys(fieldErrors).length) throw new AppError('VALIDATION_FAILED', 'Vérifiez les champs signalés.', { fieldErrors });

  const current = new Map((await getDb().select().from(siteSettings)).map((row) => [row.key, row.value]));
  for (const [key, value] of entries) {
    if (value === undefined) {
      if (!current.has(key)) continue;
      await getDb().transaction(async (tx) => {
        await tx.delete(siteSettings).where(eq(siteSettings.key, key));
        await recordAudit(tx, { actor: toAuditActor(actor), action: 'setting.cleared', entityType: 'site_setting', entityId: key, before: current.get(key) });
      });
      continue;
    }
    const definition: SettingDefinition = settingsRegistry[key];
    const previous = current.has(key) ? current.get(key) : definition.default;
    if (JSON.stringify(previous) !== JSON.stringify(value)) await updateSetting(key, value, toAuditActor(actor));
  }
}
