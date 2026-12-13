import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { auditLogs } from '@/platform/audit/schema';
import { getDb } from '@/platform/db/client';
import { decryptSecrets, encryptSecrets } from './crypto';
import { getIntegration, invalidateIntegrations, listIntegrations, saveIntegration } from './index';
import { integrationConfigs } from './schema';

const actor = { type: 'system' } as const;

afterAll(async () => {
  await getDb().delete(integrationConfigs).where(inArray(integrationConfigs.code, ['sms', 'payment', 'storage']));
  invalidateIntegrations();
});

describe('configuration des intégrations', () => {
  it('chiffre les secrets et refuse un contenu altéré', () => {
    const sealed = encryptSecrets({ token: 'secret-123' });
    expect(sealed).not.toContain('secret-123');
    expect(decryptSecrets(sealed)).toEqual({ token: 'secret-123' });
    expect(decryptSecrets(`${sealed.slice(0, -2)}xx`)).toEqual({});
  });

  it('la configuration du back-office est utilisée ; un secret laissé vide est conservé ; jamais en clair dans l’audit', async () => {
    expect((await getIntegration('sms')).driver).toBe('simulation'); // Rien de saisi, hors production.

    await saveIntegration('sms', { driver: 'twilio', values: { accountSid: 'AC123', authToken: 'jeton-tres-secret', from: '+15550001111' } }, actor);
    expect(await getIntegration('sms')).toEqual({ driver: 'twilio', accountSid: 'AC123', authToken: 'jeton-tres-secret', from: '+15550001111' });

    // Nouvel expéditeur, jeton laissé vide : le jeton enregistré reste.
    await saveIntegration('sms', { driver: 'twilio', values: { accountSid: 'AC123', authToken: '', from: 'RSA' } }, actor);
    expect(await getIntegration('sms')).toMatchObject({ driver: 'twilio', authToken: 'jeton-tres-secret', from: 'RSA' });

    const [row] = await getDb().select().from(integrationConfigs).where(eq(integrationConfigs.code, 'sms'));
    expect(row!.secrets).not.toContain('jeton-tres-secret');
    const audits = await getDb().select().from(auditLogs).where(and(eq(auditLogs.entityType, 'integration'), eq(auditLogs.entityId, 'sms')));
    expect(JSON.stringify(audits.map((a) => a.changes))).not.toContain('jeton-tres-secret');

    const view = (await listIntegrations()).find((v) => v.code === 'sms')!;
    expect(view).toMatchObject({ source: 'back-office', driver: 'twilio', storedSecrets: ['authToken'] });
    expect(JSON.stringify(view)).not.toContain('jeton-tres-secret');
  });

  it('valide les champs et revient au mode non configuré quand un élément obligatoire manque', async () => {
    await expect(saveIntegration('sms', { driver: 'twilio', values: { accountSid: '', from: '' } }, actor)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(saveIntegration('storage', { driver: 'gcs', values: { publicBucket: 'a', privateBucket: 'b', credentials: '{pas du json' } }, actor))
      .rejects.toMatchObject({ details: { fieldErrors: { credentials: 'Contenu JSON invalide' } } });
    await expect(saveIntegration('payment', { driver: 'inconnu', values: {} }, actor)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // PawaPay choisi sans jeton : paiement non configuré (simulation hors production, désactivé en production).
    await saveIntegration('payment', { driver: 'pawapay', values: { environment: 'sandbox' } }, actor);
    expect((await getIntegration('payment')).driver).toBe('simulation');
    await saveIntegration('payment', { driver: 'pawapay', values: { environment: 'production', apiToken: 'tok' } }, actor);
    expect(await getIntegration('payment')).toEqual({ driver: 'pawapay', baseUrl: 'https://api.pawapay.io', token: 'tok' });
  });
});
