import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLogs } from '@/platform/audit/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { getSetting, listSettings, updateSetting } from './index';

describe('paramètres administrables (base réelle)', () => {
  it('signale les paramètres métier non renseignés au lieu d’inventer une valeur', async () => {
    expect(await getSetting('stock.offline_payment_reservation_hours')).toBeNull();
    const view = (await listSettings()).find((item) => item.key === 'stock.offline_payment_reservation_hours');
    expect(view?.status).toBe('missing');
  });

  it('applique les valeurs par défaut neutres', async () => {
    expect(await getSetting('billing.invoices_enabled')).toBe(false);
    const view = (await listSettings()).find((item) => item.key === 'checkout.guest_enabled');
    expect(view).toMatchObject({ status: 'default', value: true });
  });

  it('refuse une valeur invalide sans rien écrire', async () => {
    const result = await updateSetting('stock.online_payment_reservation_minutes', 2, {
      type: 'system',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(await getSetting('stock.online_payment_reservation_minutes')).toBeNull();
  });

  it('enregistre une valeur valide et l’audite avec l’avant/après', async () => {
    const userId = uuidv7();
    const first = await updateSetting('contact.whatsapp_number', '+24107000000', { type: 'user', userId });
    expect(first.ok).toBe(true);
    await updateSetting('contact.whatsapp_number', '+24106000000', { type: 'user', userId });

    expect(await getSetting('contact.whatsapp_number')).toBe('+24106000000');

    const entries = await getDb()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'setting.updated'), eq(auditLogs.entityId, 'contact.whatsapp_number')))
      .orderBy(auditLogs.id);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({
      actorType: 'user',
      actorUserId: userId,
      changes: { before: '+24107000000', after: '+24106000000' },
    });
    const view = (await listSettings()).find((item) => item.key === 'contact.whatsapp_number');
    expect(view?.status).toBe('configured');
  });
});
