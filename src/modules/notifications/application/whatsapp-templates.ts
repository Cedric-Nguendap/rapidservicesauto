import 'server-only';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { getWhatsAppProvider, samplePdf, WhatsAppProviderError, type TemplateInput, type WhatsAppProvider } from '@/integrations/whatsapp';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { getIntegration, storeIntegrationSecrets } from '@/platform/integrations';
import { enqueue } from '@/platform/jobs';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { EVENTS, type EventCode } from '../domain/events';
import {
  attachmentOf, bodyProblem, defaultTemplates, exampleOf, fitsSlot, hasWhatsApp, TEMPLATE_LANGUAGE, toNamed, toNumbered, variablesOf, WHATSAPP_EVENTS,
} from '../domain/whatsapp';
import { notificationTemplates, whatsappBindings, whatsappTemplates } from '../infra/schema';

type Template = typeof whatsappTemplates.$inferSelect;
type Binding = typeof whatsappBindings.$inferSelect;

export const WEBHOOK_PATH = '/api/whatsapp/nufisend';
const WEBHOOK_EVENTS = ['message.delivered', 'message.read', 'message.failed', 'template.status'];

async function requireProvider(): Promise<WhatsAppProvider> {
  const provider = await getWhatsAppProvider();
  if (!provider) throw new AppError('PRECONDITION_FAILED', 'Configurez d’abord NufiSend dans Paramètres › Intégrations.');
  return provider;
}

/** Erreur du fournisseur présentée telle quelle à l'administrateur. */
const readable = (error: unknown) => (error instanceof WhatsAppProviderError ? new AppError('PRECONDITION_FAILED', error.message) : error);

/* ---------- Synchronisation ---------- */

/** Associe un modèle livré avec l'application à son événement, sans jamais remplacer un choix existant. */
async function bindDefault(executor: Executor, template: Pick<Template, 'id' | 'name' | 'language' | 'bodyVariables'>) {
  const def = defaultTemplates(getEnv().APP_URL).find((d) => d.name === template.name && template.language === TEMPLATE_LANGUAGE);
  if (!def || def.variables.length !== template.bodyVariables) return;
  await executor.insert(whatsappBindings).values({ eventCode: def.event, withFile: def.withFile, templateId: template.id, variables: def.variables }).onConflictDoNothing();
}

/** Relit tous les modèles chez le fournisseur, y compris ceux créés directement dans NufiSend. */
async function importTemplates(provider: WhatsAppProvider): Promise<void> {
  const remote = await provider.listTemplates();
  if (!remote) return;
  await getDb().transaction(async (tx) => {
    const local = await tx.select().from(whatsappTemplates).for('update');
    const keyOf = (t: { name: string; language: string }) => `${t.name}|${t.language}`;
    const known = new Map(local.map((t) => [keyOf(t), t]));
    for (const t of remote) {
      const values = {
        category: t.category, status: t.status, reason: t.rejectedReason, headerFormat: t.headerFormat, headerText: t.headerText,
        body: t.body, bodyVariables: t.bodyVariables, footer: t.footer, buttons: t.buttons,
      };
      const existing = known.get(keyOf(t));
      if (existing) {
        await tx.update(whatsappTemplates).set(values).where(eq(whatsappTemplates.id, existing.id));
        known.delete(keyOf(t));
      } else {
        const [row] = await tx.insert(whatsappTemplates).values({ name: t.name, language: t.language, ...values }).returning();
        await bindDefault(tx, row!);
      }
    }
    // Supprimés chez le fournisseur : gardés s'ils servent à un événement (pour être soumis de nouveau).
    const gone = [...known.values()].filter((t) => !['SUBMITTING', 'ERROR'].includes(t.status)).map((t) => t.id);
    if (!gone.length) return;
    const used = (await tx.select({ id: whatsappBindings.templateId }).from(whatsappBindings).where(inArray(whatsappBindings.templateId, gone))).map((r) => r.id);
    const unused = gone.filter((id) => !used.includes(id));
    if (unused.length) await tx.delete(whatsappTemplates).where(inArray(whatsappTemplates.id, unused));
    if (used.length) await tx.update(whatsappTemplates).set({ status: 'MISSING', reason: null }).where(inArray(whatsappTemplates.id, used));
  });
}

/** Déclare notre adresse de retour chez NufiSend et garde le secret de signature. Renvoie `false` si c'est impossible. */
async function ensureWebhook(provider: WhatsAppProvider): Promise<boolean> {
  const config = await getIntegration('whatsapp');
  if (config.driver !== 'nufisend') return true;
  const url = `${getEnv().APP_URL}${WEBHOOK_PATH}`;
  if (!url.startsWith('https://')) return false;
  const declared = (await provider.listWebhooks()).filter((w) => w.url === url);
  const current = declared.find((w) => w.id === config.webhookId && config.webhookSecret);
  if (current) {
    if (!current.isActive) await provider.enableWebhook(current.id, WEBHOOK_EVENTS);
    return true;
  }
  // Le secret n'est donné qu'à la création : un ancien webhook dont on ne l'a pas est remplacé.
  for (const old of declared) await provider.deleteWebhook(old.id);
  const created = await provider.createWebhook(url, WEBHOOK_EVENTS);
  await storeIntegrationSecrets('whatsapp', { webhookId: created.id, webhookSecret: created.secret });
  return true;
}

/**
 * Bouton « Synchroniser » : relit les modèles de NufiSend, puis soumet à Meta tous ceux de l'application qui
 * n'y sont pas encore. La soumission se fait en arrière-plan (un appel par modèle).
 */
export async function syncWhatsAppTemplates(actor: Actor): Promise<string> {
  requirePermission(actor, 'settings.manage');
  const provider = await requireProvider();
  let webhook: boolean;
  try {
    const account = await provider.account();
    if (account.status !== 'connected') throw new AppError('PRECONDITION_FAILED', 'Aucun numéro WhatsApp n’est connecté : connectez-le d’abord dans NufiSend.');
    webhook = await ensureWebhook(provider);
    await importTemplates(provider);
  } catch (error) {
    throw readable(error);
  }

  const submitted = await getDb().transaction(async (tx) => {
    const bound = new Set((await tx.select().from(whatsappBindings)).map((b) => `${b.eventCode}:${b.withFile}`));
    for (const def of defaultTemplates(getEnv().APP_URL)) {
      if (bound.has(`${def.event}:${def.withFile}`)) continue;
      const [row] = await tx.insert(whatsappTemplates).values({
        name: def.name, language: TEMPLATE_LANGUAGE, category: def.category, status: 'SUBMITTING', headerFormat: def.headerFormat, body: def.body,
        bodyVariables: def.variables.length, footer: def.footer, buttons: def.buttons,
      }).onConflictDoNothing().returning();
      if (row) await bindDefault(tx, row);
    }
    const bindings = tx.select({ id: whatsappBindings.templateId }).from(whatsappBindings);
    await tx.update(whatsappTemplates).set({ status: 'SUBMITTING', reason: null })
      .where(and(inArray(whatsappTemplates.status, ['ERROR', 'MISSING']), inArray(whatsappTemplates.id, bindings)));
    const waiting = await tx.$count(whatsappTemplates, eq(whatsappTemplates.status, 'SUBMITTING'));
    if (waiting) await enqueue('whatsapp.submit_templates', {}, { tx });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'whatsapp_templates.synced', entityType: 'whatsapp_template', entityId: 'all', after: { submitted: waiting } });
    return waiting;
  });
  return [
    submitted ? `Synchronisation faite : ${submitted} modèle${submitted > 1 ? 's' : ''} en cours de soumission à Meta.` : 'Synchronisation faite : tous les modèles sont déjà dans NufiSend.',
    webhook ? '' : 'Le suivi des livraisons demande une adresse publique en https.',
  ].filter(Boolean).join(' ');
}

/** Demande complète envoyée à Meta ; les exemples viennent des variables associées. */
async function inputFor(provider: WhatsAppProvider, t: Template, binding: Binding): Promise<TemplateInput> {
  return {
    name: t.name, language: t.language, category: t.category, body: t.body, bodyExamples: binding.variables.map(exampleOf), headerFormat: t.headerFormat,
    headerText: t.headerText, headerExample: binding.headerVariable ? exampleOf(binding.headerVariable) : null,
    headerFileId: t.headerFormat === 'DOCUMENT' ? await provider.uploadFile({ filename: 'exemple.pdf', content: samplePdf(), mimeType: 'application/pdf' }) : null,
    footer: t.footer, buttons: t.buttons.map((b) => (b.url?.includes('{{1}}') ? { ...b, urlExample: b.url.replace('{{1}}', 'commande/CMD-2026-00125') } : b)),
  };
}

/** Tâche de fond : soumet les modèles en attente. Reprise possible : un modèle soumis change de statut aussitôt. */
export async function submitWhatsAppTemplates(): Promise<void> {
  const provider = await getWhatsAppProvider();
  if (!provider) return;
  const db = getDb();
  const rows = await db.select({ template: whatsappTemplates, binding: whatsappBindings }).from(whatsappTemplates)
    .innerJoin(whatsappBindings, eq(whatsappBindings.templateId, whatsappTemplates.id))
    .where(eq(whatsappTemplates.status, 'SUBMITTING')).orderBy(asc(whatsappTemplates.name));
  const seen = new Set<string>();
  let refused = false;
  for (const { template, binding } of rows) {
    if (seen.has(template.id)) continue;
    seen.add(template.id);
    const mine = and(eq(whatsappTemplates.id, template.id), eq(whatsappTemplates.status, 'SUBMITTING'));
    try {
      const review = await provider.createTemplate(await inputFor(provider, template, binding));
      await db.update(whatsappTemplates).set({ status: review.status, category: review.category, reason: review.rejectedReason }).where(mine);
    } catch (error) {
      if (!(error instanceof WhatsAppProviderError) || (error.retryable && error.status !== 409)) throw error;
      refused = true;
      await db.update(whatsappTemplates).set({ status: 'ERROR', reason: error.message }).where(mine);
    }
  }
  // Un refus « nom déjà pris » veut dire que le modèle existe : sa relecture rétablit le bon statut.
  if (refused) await importTemplates(provider);
}

/** Relit les statuts : annonce de NufiSend (`force`) ou vérification régulière s'il reste des modèles en examen. */
export async function refreshWhatsAppTemplates({ force = false }: { force?: boolean } = {}): Promise<void> {
  if (!force && !(await getDb().$count(whatsappTemplates, inArray(whatsappTemplates.status, ['PENDING', 'PAUSED'])))) return;
  const provider = await getWhatsAppProvider();
  if (provider) await importTemplates(provider);
}

/* ---------- Écran d'administration ---------- */

export async function getWhatsAppOverview(actor: Actor) {
  requirePermission(actor, 'settings.read');
  const db = getDb();
  const [templates, bindings, overrides, config] = await Promise.all([
    db.select().from(whatsappTemplates).orderBy(asc(whatsappTemplates.name)),
    db.select().from(whatsappBindings),
    db.select().from(notificationTemplates).where(eq(notificationTemplates.channel, 'whatsapp')),
    getIntegration('whatsapp'),
  ]);
  const byId = new Map(templates.map((t) => [t.id, t]));
  const used = new Set(bindings.map((b) => b.templateId));
  const choice = (t: Template) => ({
    id: t.id, name: t.name, language: t.language, status: t.status, headerFormat: t.headerFormat, body: t.body, bodyVariables: t.bodyVariables,
    headerVariable: !!t.headerText?.includes('{{1}}'),
  });
  return {
    driver: config.driver,
    events: WHATSAPP_EVENTS.map((event) => ({
      event, label: EVENTS[event].label, category: EVENTS[event].category, variables: [...variablesOf(event)],
      isActive: overrides.find((o) => o.eventCode === event)?.isActive ?? true,
      slots: (attachmentOf(event) ? [false, true] : [false]).map((withFile) => {
        const binding = bindings.find((b) => b.eventCode === event && b.withFile === withFile);
        const template = binding && byId.get(binding.templateId);
        return {
          withFile,
          template: template ? { ...choice(template), reason: template.reason, category: template.category, footer: template.footer, buttons: template.buttons, text: toNamed(template.body, binding.variables) } : null,
          variables: binding?.variables ?? [], boundHeaderVariable: binding?.headerVariable ?? null,
        };
      }),
    })),
    choices: templates.map(choice),
    unassigned: templates.filter((t) => !used.has(t.id)).map((t) => ({ ...choice(t), category: t.category, reason: t.reason })),
    waiting: templates.filter((t) => ['SUBMITTING', 'PENDING'].includes(t.status)).length,
    submitting: templates.some((t) => t.status === 'SUBMITTING'),
    approved: templates.filter((t) => t.status === 'APPROVED').length,
  };
}

const eventOf = (event: string): EventCode => {
  if (!hasWhatsApp(event)) throw new AppError('NOT_FOUND', 'Événement inconnu.');
  return event;
};

/** Choisit le modèle d'un événement (avec ou sans fichier) et la donnée placée dans chaque variable. */
export async function bindWhatsAppTemplate(
  actor: Actor, input: { event: string; withFile: boolean; templateId: string | null; variables: string[]; headerVariable: string | null },
): Promise<void> {
  requirePermission(actor, 'settings.manage');
  const event = eventOf(input.event);
  if (input.withFile && !attachmentOf(event)) throw new AppError('VALIDATION_FAILED', 'Cet événement n’a pas de document à joindre.');
  const slot = and(eq(whatsappBindings.eventCode, event), eq(whatsappBindings.withFile, input.withFile));
  await getDb().transaction(async (tx) => {
    if (!input.templateId) {
      await tx.delete(whatsappBindings).where(slot);
    } else {
      const [template] = await tx.select().from(whatsappTemplates).where(eq(whatsappTemplates.id, input.templateId));
      if (!template) throw new AppError('NOT_FOUND', 'Modèle introuvable.');
      if (!fitsSlot(template.headerFormat, input.withFile)) {
        throw new AppError('VALIDATION_FAILED', input.withFile ? 'Choisissez un modèle dont l’en-tête est un document.' : 'Ce modèle demande un fichier : il ne peut pas servir aux messages sans fichier.');
      }
      const allowed = variablesOf(event);
      const variables = input.variables.slice(0, template.bodyVariables);
      if (variables.length !== template.bodyVariables || variables.some((v) => !allowed.includes(v))) {
        throw new AppError('VALIDATION_FAILED', 'Indiquez la donnée à placer dans chaque variable du modèle.');
      }
      const needsHeader = !!template.headerText?.includes('{{1}}');
      if (needsHeader && !(input.headerVariable && allowed.includes(input.headerVariable))) throw new AppError('VALIDATION_FAILED', 'Indiquez la donnée à placer dans l’en-tête.');
      const button = template.buttons.find((b) => b.type === 'URL' && b.url?.includes('{{1}}'));
      if (button && (!allowed.includes('url') || !`${getEnv().APP_URL}/`.startsWith(button.url!.split('{{1}}')[0]!))) {
        throw new AppError('VALIDATION_FAILED', `Le bouton du modèle doit ouvrir ${getEnv().APP_URL}/{{1}}, et l’événement doit avoir un lien.`);
      }
      const values = { templateId: template.id, variables, headerVariable: needsHeader ? input.headerVariable : null, updatedBy: actor.userId };
      await tx.insert(whatsappBindings).values({ eventCode: event, withFile: input.withFile, ...values })
        .onConflictDoUpdate({ target: [whatsappBindings.eventCode, whatsappBindings.withFile], set: { ...values, updatedAt: sql`now()` } });
    }
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'whatsapp_template.assigned', entityType: 'whatsapp_template', entityId: event, after: input });
  });
}

/**
 * Modifie le texte du modèle d'un événement et le soumet de nouveau à Meta. Pendant l'examen, le modèle n'est
 * pas utilisable : le SMS part à sa place.
 */
export async function editWhatsAppTemplate(actor: Actor, input: { event: string; withFile: boolean; text: string }): Promise<string> {
  requirePermission(actor, 'settings.manage');
  const event = eventOf(input.event);
  const problem = bodyProblem(input.text, variablesOf(event));
  if (problem) throw new AppError('VALIDATION_FAILED', problem, { fieldErrors: { text: problem } });
  const provider = await requireProvider();
  const db = getDb();
  const [current] = await db.select({ template: whatsappTemplates, binding: whatsappBindings }).from(whatsappBindings)
    .innerJoin(whatsappTemplates, eq(whatsappTemplates.id, whatsappBindings.templateId))
    .where(and(eq(whatsappBindings.eventCode, event), eq(whatsappBindings.withFile, input.withFile)));
  if (!current) throw new AppError('NOT_FOUND', 'Aucun modèle associé.');
  const { template, binding } = current;
  const others = await db.$count(whatsappBindings, eq(whatsappBindings.templateId, template.id));
  if (others > 1) throw new AppError('CONFLICT', 'Ce modèle sert à plusieurs événements : associez d’abord un modèle différent à chacun.');
  const { body, variables } = toNumbered(input.text.replace(/\r\n/g, '\n'));
  const next: Template = { ...template, body, bodyVariables: variables.length };
  const known = !['SUBMITTING', 'ERROR', 'MISSING'].includes(template.status);

  let review = { status: 'SUBMITTING', category: template.category, rejectedReason: null as string | null };
  if (known) {
    try {
      review = await provider.updateTemplate(await inputFor(provider, next, { ...binding, variables }));
    } catch (error) {
      throw readable(error);
    }
  }
  await db.transaction(async (tx) => {
    await tx.update(whatsappTemplates).set({ body, bodyVariables: variables.length, status: review.status, category: review.category, reason: review.rejectedReason }).where(eq(whatsappTemplates.id, template.id));
    await tx.update(whatsappBindings).set({ variables, updatedBy: actor.userId }).where(eq(whatsappBindings.id, binding.id));
    if (!known) await enqueue('whatsapp.submit_templates', {}, { tx });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'whatsapp_template.updated', entityType: 'whatsapp_template', entityId: template.name, before: { body: template.body }, after: { body } });
  });
  return review.status === 'APPROVED' ? 'Modèle modifié et approuvé.' : 'Modèle soumis à Meta. Il sera utilisé dès son approbation ; le SMS part en attendant.';
}

/** Coupe ou rétablit WhatsApp pour un événement (le SMS reprend sa place). */
export async function setWhatsAppEvent(actor: Actor, input: { event: string; isActive: boolean }): Promise<void> {
  requirePermission(actor, 'settings.manage');
  const event = eventOf(input.event);
  await getDb().transaction(async (tx) => {
    const values = { body: '', isActive: input.isActive, updatedBy: actor.userId };
    await tx.insert(notificationTemplates).values({ eventCode: event, channel: 'whatsapp', ...values })
      .onConflictDoUpdate({ target: [notificationTemplates.eventCode, notificationTemplates.channel], set: values });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'notification_template.updated', entityType: 'notification_template', entityId: `${event}:whatsapp`, after: { isActive: input.isActive } });
  });
}
