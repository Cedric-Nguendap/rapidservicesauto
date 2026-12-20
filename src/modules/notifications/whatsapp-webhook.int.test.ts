import { eq } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';
import { getDb } from '@/platform/db/client';
import { getIntegration, invalidateIntegrations, saveIntegration } from '@/platform/integrations';
import { integrationConfigs } from '@/platform/integrations/schema';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { syncWhatsAppTemplates } from './index';
import { whatsappTemplates } from './infra/schema';

// Lu au premier usage de la configuration : adresse publique, comme en production.
process.env.APP_URL = 'https://exemple.test';
const root = systemActor('test');

afterAll(async () => {
  vi.unstubAllGlobals();
  await getDb().delete(whatsappTemplates);
  await getDb().delete(integrationConfigs).where(eq(integrationConfigs.code, 'whatsapp'));
  invalidateIntegrations();
});

it('la synchronisation déclare l’adresse de retour une seule fois et remplace celle dont le secret est inconnu', async () => {
  let hooks = [
    { _id: 'ancien', url: 'https://exemple.test/api/whatsapp/nufisend', isActive: true },
    { _id: 'autre', url: 'https://ailleurs.test/hook', isActive: true },
  ];
  let created = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const path = new URL(input).pathname;
    const reply = (data: unknown) => Response.json({ data });
    if (path === '/v1/me') return reply({ organization: { name: 'T', whatsapp: { status: 'connected' } } });
    if (path.startsWith('/v1/templates')) return reply([]);
    if (init.method === 'GET') return reply(hooks);
    if (init.method === 'POST') {
      const hook = { _id: `h${++created}`, url: JSON.parse(String(init.body)).url as string, isActive: true };
      hooks.push(hook);
      return reply({ ...hook, secret: 'whsec_nouveau' });
    }
    if (init.method === 'PATCH') { hooks = hooks.map((h) => (path.endsWith(h._id) ? { ...h, isActive: true } : h)); return reply({}); }
    hooks = hooks.filter((h) => !path.endsWith(`/${h._id}`));
    return reply({ deleted: true });
  }));
  await saveIntegration('whatsapp', { driver: 'nufisend', values: { apiKey: 'nfs_org_test' } }, toAuditActor(root));

  await syncWhatsAppTemplates(root);
  expect(hooks.map((h) => h._id)).toEqual(['autre', 'h1']);
  expect(await getIntegration('whatsapp')).toMatchObject({ webhookId: 'h1', webhookSecret: 'whsec_nouveau' });

  hooks = hooks.map((h) => ({ ...h, isActive: false })); // Désactivé par NufiSend après trop d'échecs.
  await syncWhatsAppTemplates(root);
  expect(created).toBe(1);
  expect(hooks.find((h) => h._id === 'h1')!.isActive).toBe(true);
});
