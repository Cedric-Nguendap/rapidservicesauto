import { createHmac } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/platform/db/client';
import { getIntegration, invalidateIntegrations, saveIntegration } from '@/platform/integrations';
import { integrationConfigs } from '@/platform/integrations/schema';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { uuidv7 } from '@/platform/ids';
import {
  bindWhatsAppTemplate, editWhatsAppTemplate, getWhatsAppOverview, handleWhatsAppWebhook, notifyNow, refreshWhatsAppTemplates, registerAttachmentRenderer,
  retryNotification, sendNotification, setWhatsAppEvent, submitWhatsAppTemplates, syncWhatsAppTemplates, type EventCode,
} from './index';
import { defaultTemplates } from './domain/whatsapp';
import { notifications, notificationTemplates, whatsappTemplates } from './infra/schema';

const root = systemActor('test');
const audit = toAuditActor(root);
const SECRET = 'whsec_test';

interface SentBody { template: { name: string }; recipients: { variables: string[] }[] }

/** NufiSend simulé : modèles en mémoire, messages reçus, pannes à la demande. */
const nufi = {
  templates: [] as Record<string, unknown>[],
  sent: [] as { body: SentBody; key: string }[],
  files: 0,
  failSend: null as Response | null,
  reset() { this.sent = []; this.failSend = null; },
};
const ok = (data: unknown) => Response.json({ statusCode: 200, message: 'ok', data });

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const route = `${init?.method} ${url.pathname}`;
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
  if (route === 'GET /v1/me') return ok({ organization: { name: 'Test', whatsapp: { status: 'connected' } } });
  if (route === 'POST /v1/templates/sync') return ok([]);
  if (route === 'GET /v1/templates') return ok(nufi.templates);
  if (route === 'POST /v1/files') return ok({ fileId: `file-${++nufi.files}` });
  if (route === 'POST /v1/templates') {
    const t = { ...body, status: 'PENDING', bodyVariables: body.bodyExamples.length, rejectedReason: null };
    nufi.templates.push(t);
    return ok([t]);
  }
  if (init?.method === 'PATCH') {
    const t = nufi.templates.find((x) => url.pathname.endsWith(`/${x.name}`))!;
    Object.assign(t, body, { status: 'PENDING', bodyVariables: body.bodyExamples.length });
    return ok([t]);
  }
  if (route === 'POST /v1/messages/send') {
    if (nufi.failSend) return nufi.failSend.clone();
    nufi.sent.push({ body, key: (init!.headers as Record<string, string>)['Idempotency-Key']! });
    return ok({ _id: `msg-${nufi.sent.length}` });
  }
  return Response.json({ error: 'NotFound', message: [route] }, { status: 404 });
});

const approve = (...names: string[]) => {
  for (const t of nufi.templates) if (!names.length || names.includes(String(t.name))) t.status = 'APPROVED';
};
const rowsOf = async (key: string) => Object.fromEntries((await getDb().select().from(notifications).where(eq(notifications.customerId, key))).map((n) => [n.channel, n]));

/** Crée une notification pour un « client » propre au test et exécute l'envoi WhatsApp. */
async function fire(event: EventCode, data: Record<string, string>, attachment?: { kind: 'quote' | 'invoice' | 'receipt'; id: string }) {
  const customerId = uuidv7();
  await notifyNow({ event, to: { phone: '+24177000000', customerId }, data, dedupeKey: customerId, attachment });
  const created = await rowsOf(customerId);
  if (created.whatsapp) await sendNotification(created.whatsapp.id).catch(() => undefined);
  return { customerId, created, after: await rowsOf(customerId) };
}
const ready = { name: 'Awa', number: 'CMD-1', code: '123 456', url: 'http://localhost:3000/commande/CMD-1?t=abc' };
const quote = { name: 'Awa', number: 'DEV-1', total: '10 000 FCFA', validUntil: '31/01/2027', url: 'http://localhost:3000/devis/DEV-1' };

async function webhook(type: string, data: Record<string, unknown>, secret = SECRET) {
  const raw = JSON.stringify({ id: uuidv7(), type, data });
  const t = Math.floor(Date.now() / 1000);
  return handleWhatsAppWebhook(raw, `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`);
}

beforeAll(async () => {
  vi.stubGlobal('fetch', fakeFetch);
  await saveIntegration('whatsapp', { driver: 'nufisend', values: { apiKey: 'nfs_org_test' } }, audit);
  const { storeIntegrationSecrets } = await import('@/platform/integrations');
  await storeIntegrationSecrets('whatsapp', { webhookId: 'w1', webhookSecret: SECRET });
  await updateSetting('notifications.whatsapp_enabled', true, audit);
});
beforeEach(() => nufi.reset());
afterAll(async () => {
  vi.unstubAllGlobals();
  await updateSetting('notifications.whatsapp_enabled', false, audit);
  await getDb().delete(whatsappTemplates);
  await getDb().delete(notificationTemplates).where(eq(notificationTemplates.channel, 'whatsapp'));
  await getDb().delete(integrationConfigs).where(inArray(integrationConfigs.code, ['whatsapp']));
  invalidateIntegrations();
});

describe('WhatsApp par NufiSend', () => {
  it('la synchronisation soumet une seule fois les modèles absents ; rien ne part avant l’approbation', async () => {
    const total = defaultTemplates('http://localhost:3000').length;
    expect(await syncWhatsAppTemplates(root)).toContain(`${total} modèles en cours de soumission`);
    await submitWhatsAppTemplates();
    expect(nufi.templates).toHaveLength(total);
    expect(nufi.templates.find((t) => t.name === 'rsa_quote_sent_pdf')).toMatchObject({ headerFormat: 'DOCUMENT', headerFileId: expect.stringContaining('file-') });
    expect(await syncWhatsAppTemplates(root)).toContain('déjà dans NufiSend');
    await submitWhatsAppTemplates();
    expect(nufi.templates).toHaveLength(total);

    const { created } = await fire('order.ready', ready);
    expect(Object.keys(created)).toEqual(['sms']);
  });

  it('un modèle approuvé est utilisé aussitôt, à la place du SMS', async () => {
    approve();
    expect(await webhook('template.status', {})).toBe('ok');
    await refreshWhatsAppTemplates({ force: true });
    const { created, after } = await fire('order.ready', ready);
    expect(Object.keys(created)).toEqual(['whatsapp']);
    expect(after.whatsapp!.status).toBe('sent');
    expect(nufi.sent[0]!.body).toMatchObject({
      template: { name: 'rsa_order_ready', language: 'fr' },
      recipients: [{ to: '+24177000000', variables: ['Awa', 'CMD-1', '123 456'], urlVariableValue: 'commande/CMD-1?t=abc' }],
    });
  });

  it('choisit le modèle avec document quand il y en a un, sinon le modèle simple', async () => {
    registerAttachmentRenderer(async ({ id }) => (id === 'absent' ? null : { filename: 'DEV-1.pdf', pdf: Buffer.from('%PDF') }));
    await fire('quote.sent', quote, { kind: 'quote', id: uuidv7() });
    expect(nufi.sent[0]!.body).toMatchObject({ template: { name: 'rsa_quote_sent_pdf' }, recipients: [{ fileId: expect.stringContaining('file-') }] });
    await fire('quote.sent', quote, { kind: 'quote', id: 'absent' });
    expect(nufi.sent[1]!.body.template.name).toBe('rsa_quote_sent');
    expect(nufi.sent[1]!.body.recipients[0]).not.toHaveProperty('fileId');
  });

  it('un refus définitif déclenche le SMS ; un incident passager est réessayé avec la même clé', async () => {
    nufi.failSend = Response.json({ error: 'Contacts/Unsubscribed', message: ['Client désinscrit.'] }, { status: 403 });
    const refused = await fire('order.ready', ready);
    expect(refused.after.whatsapp).toMatchObject({ status: 'skipped', skipReason: expect.stringContaining('Client désinscrit') });
    expect(refused.after.sms).toMatchObject({ status: 'queued', recipient: '+24177000000' });

    nufi.failSend = Response.json({}, { status: 503 });
    const busy = await fire('order.ready', ready);
    expect(busy.after.whatsapp!.status).toBe('failed');
    expect(busy.after.sms).toBeUndefined();
    nufi.failSend = null;
    await sendNotification(busy.after.whatsapp!.id);
    expect(nufi.sent.at(-1)!.key).toBe(busy.after.whatsapp!.providerState!.key);
    expect((await rowsOf(busy.customerId)).whatsapp!.status).toBe('sent');
  });

  it('après trois incidents, le SMS prend le relais une seule fois', async () => {
    nufi.failSend = Response.json({}, { status: 500 });
    const { customerId, after } = await fire('order.ready', ready);
    await sendNotification(after.whatsapp!.id).catch(() => undefined);
    await sendNotification(after.whatsapp!.id);
    const rows = await getDb().select().from(notifications).where(and(eq(notifications.customerId, customerId), eq(notifications.channel, 'sms')));
    expect(rows).toHaveLength(1);
  });

  it('les retours signés mettent à jour l’état ; un retour non signé est refusé', async () => {
    const { customerId, after } = await fire('order.ready', ready);
    const reference = after.whatsapp!.providerState!.key;
    expect(await webhook('message.delivered', { reference }, 'faux')).toBe('unauthorized');
    expect(await webhook('message.read', { reference, timestamp: '2026-12-20T10:00:05.000Z' })).toBe('ok');
    expect(await webhook('message.delivered', { reference, timestamp: '2026-12-20T10:00:04.000Z' })).toBe('ok');
    const row = (await rowsOf(customerId)).whatsapp!;
    expect(row.readAt).not.toBeNull();
    expect(row.deliveredAt).not.toBeNull();
    // Un échec tardif ne fait pas partir un SMS pour un message déjà lu.
    await webhook('message.failed', { reference, error: 'x' });
    expect((await rowsOf(customerId)).sms).toBeUndefined();
  });

  it('un échec annoncé après l’envoi fait partir le SMS, même annoncé deux fois', async () => {
    const { customerId, after } = await fire('order.ready', ready);
    const reference = after.whatsapp!.providerState!.key;
    await webhook('message.failed', { reference, error: 'Numéro sans WhatsApp' });
    await webhook('message.failed', { reference, error: 'Numéro sans WhatsApp' });
    const rows = await rowsOf(customerId);
    expect(rows.whatsapp).toMatchObject({ status: 'skipped', skipReason: expect.stringContaining('Numéro sans WhatsApp') });
    expect(rows.sms).toBeDefined();
  });

  it('sans SMS prévu, l’échec reste visible et peut être relancé avec une nouvelle clé', async () => {
    nufi.failSend = Response.json({ message: 'Refusé' }, { status: 422 });
    const { customerId, after } = await fire('order.completed', ready);
    expect(after.whatsapp!.status).toBe('failed');
    nufi.failSend = null;
    await retryNotification(root, after.whatsapp!.id);
    await sendNotification(after.whatsapp!.id);
    const row = (await rowsOf(customerId)).whatsapp!;
    expect(row.status).toBe('sent');
    expect(nufi.sent.at(-1)!.key).not.toBe(after.whatsapp!.providerState!.key);
  });

  it('un texte modifié repasse en examen : le SMS reprend en attendant', async () => {
    await expect(editWhatsAppTemplate(root, { event: 'order.ready', withFile: false, text: 'Code : {{code}}' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await editWhatsAppTemplate(root, { event: 'order.ready', withFile: false, text: 'La commande {{number}} est prête, {{name}}. Le code {{code}} est à présenter au comptoir.' });
    expect(Object.keys((await fire('order.ready', ready)).created)).toEqual(['sms']);
    approve();
    await refreshWhatsAppTemplates();
    await fire('order.ready', ready);
    expect(nufi.sent.at(-1)!.body.recipients[0]!.variables).toEqual(['CMD-1', 'Awa', '123 456']);
  });

  it('un modèle créé dans NufiSend s’associe à un événement', async () => {
    nufi.templates.push({ name: 'mon_modele', language: 'fr', category: 'UTILITY', status: 'APPROVED', bodyVariables: 1, headerFormat: null, body: 'La commande {{1}} vous attend.', buttons: [] });
    await syncWhatsAppTemplates(root);
    const custom = (await getWhatsAppOverview(root)).unassigned.find((t) => t.name === 'mon_modele')!;
    const base = { event: 'order.ready', templateId: custom.id, headerVariable: null };
    await expect(bindWhatsAppTemplate(root, { ...base, withFile: false, variables: ['inconnue'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(bindWhatsAppTemplate(root, { ...base, event: 'quote.sent', withFile: true, variables: ['number'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await bindWhatsAppTemplate(root, { ...base, withFile: false, variables: ['number'] });
    await fire('order.ready', ready);
    expect(nufi.sent[0]!.body).toMatchObject({ template: { name: 'mon_modele' }, recipients: [{ variables: ['CMD-1'] }] });
    // La synchronisation suivante garde ce choix.
    await syncWhatsAppTemplates(root);
    await fire('order.ready', ready);
    expect(nufi.sent[1]!.body.template.name).toBe('mon_modele');
  });

  it('se coupe par message, et peut s’ajouter au SMS', async () => {
    await setWhatsAppEvent(root, { event: 'order.ready', isActive: false });
    expect(Object.keys((await fire('order.ready', ready)).created)).toEqual(['sms']);
    await setWhatsAppEvent(root, { event: 'order.ready', isActive: true });
    await updateSetting('notifications.whatsapp_keep_sms', true, audit);
    expect(Object.keys((await fire('order.ready', ready)).created).sort()).toEqual(['sms', 'whatsapp']);
    await updateSetting('notifications.whatsapp_keep_sms', false, audit);
  });

  it('enregistrer de nouveau la configuration conserve la signature des retours', async () => {
    await saveIntegration('whatsapp', { driver: 'nufisend', values: { apiKey: '' } }, audit);
    expect(await getIntegration('whatsapp')).toMatchObject({ driver: 'nufisend', apiKey: 'nfs_org_test', webhookSecret: SECRET });
  });
});
