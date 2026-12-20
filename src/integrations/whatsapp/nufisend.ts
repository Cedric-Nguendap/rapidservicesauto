import 'server-only';
import { z } from 'zod';
import type { HeaderFormat, RemoteTemplate, TemplateInput, TemplateMessage, TemplateReview, WhatsAppProvider } from './types';

/** Documentation : https://nufisend-api.ndewa-360.com/api-docs */
const BASE_URL = 'https://nufisend-api.ndewa-360.com';

/** Échec signalé par NufiSend. `retryable` : incident passager, la même requête peut aboutir plus tard. */
export class WhatsAppProviderError extends Error {
  readonly retryable: boolean;
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'WhatsAppProviderError';
    // 409 : requête identique encore en cours de traitement chez NufiSend.
    this.retryable = status === 0 || status === 409 || status === 429 || status >= 500;
  }
}

const HEADERS: readonly string[] = ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'];
const optional = z.string().nullish().transform((v) => v || null);

const templateSchema = z.object({
  name: z.string(),
  language: z.string(),
  category: z.string().nullish().transform((v) => v ?? 'UTILITY'),
  status: z.string(),
  rejectedReason: optional,
  bodyVariables: z.number().nullish().transform((v) => v ?? 0),
  headerFormat: z.string().nullish().transform((v) => (v && HEADERS.includes(v) ? v : 'NONE') as HeaderFormat),
  headerText: optional,
  body: z.string().nullish().transform((v) => v ?? ''),
  footer: optional,
  buttons: z.array(z.object({ type: z.string(), text: z.string().nullish().transform((v) => v ?? ''), url: optional, phoneNumber: optional })).nullish().transform((v) => v ?? []),
});
const accountSchema = z.object({
  organization: z.object({
    name: z.string().nullish(),
    whatsapp: z.object({ status: z.string(), displayPhoneNumber: optional, verifiedName: optional, qualityRating: optional }).nullish(),
  }).nullish(),
});
const webhookSchema = z.object({ _id: z.string(), url: z.string(), isActive: z.boolean().nullish().transform((v) => v ?? true) });

export class NufiSendProvider implements WhatsAppProvider {
  readonly code = 'nufisend';
  constructor(private readonly apiKey: string, private readonly fetchFn: typeof fetch = fetch) {}

  private async call<S extends z.ZodType>(method: string, path: string, schema: S, body?: unknown, headers: Record<string, string> = {}): Promise<z.output<S>> {
    const isForm = body instanceof FormData;
    let response: Response;
    try {
      response = await this.fetchFn(`${BASE_URL}${path}`, {
        method,
        headers: { 'X-API-Key': this.apiKey, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new WhatsAppProviderError(0, 'Network', `NufiSend injoignable : ${(error as Error).message}`);
    }
    const payload = (await response.json().catch(() => ({}))) as { data?: unknown; error?: string; message?: string | string[] };
    if (!response.ok) {
      const message = [payload.message ?? 'erreur inconnue'].flat().join(' ');
      throw new WhatsAppProviderError(response.status, payload.error ?? String(response.status), `NufiSend ${response.status} : ${message}`.slice(0, 500));
    }
    const parsed = schema.safeParse(payload.data);
    if (!parsed.success) throw new WhatsAppProviderError(502, 'InvalidResponse', `Réponse NufiSend inattendue (${method} ${path.split('?')[0]})`);
    return parsed.data;
  }

  async account() {
    const { organization } = await this.call('GET', '/v1/me', accountSchema);
    if (!organization) {
      throw new WhatsAppProviderError(403, 'PersonalKey', 'Cette clé est personnelle. Créez une clé d’organisation (nfs_org_…) dans NufiSend.');
    }
    const w = organization.whatsapp;
    return { status: w?.status ?? 'disconnected', phone: w?.displayPhoneNumber ?? null, name: w?.verifiedName ?? organization.name ?? null, quality: w?.qualityRating ?? null };
  }

  async listTemplates(): Promise<RemoteTemplate[]> {
    // La synchronisation relit les statuts chez Meta ; la liste complète vient ensuite.
    await this.call('POST', '/v1/templates/sync', z.unknown());
    return this.call('GET', '/v1/templates?status=all', z.array(templateSchema));
  }

  private async submit(method: 'POST' | 'PATCH', path: string, input: TemplateInput): Promise<TemplateReview> {
    const body = {
      name: input.name, language: input.language, category: input.category, body: input.body, bodyExamples: input.bodyExamples,
      ...(input.headerFormat !== 'NONE' ? { headerFormat: input.headerFormat } : {}),
      ...(input.headerText ? { headerText: input.headerText } : {}),
      ...(input.headerExample ? { headerExample: input.headerExample } : {}),
      ...(input.headerFileId ? { headerFileId: input.headerFileId } : {}),
      ...(input.footer ? { footer: input.footer } : {}),
      ...(input.buttons.length ? {
        buttons: input.buttons.map((b) => ({
          type: b.type, text: b.text, ...(b.url ? { url: b.url } : {}), ...(b.urlExample ? { urlExample: b.urlExample } : {}), ...(b.phoneNumber ? { phoneNumber: b.phoneNumber } : {}),
        })),
      } : {}),
    };
    const rows = await this.call(method, path, z.union([z.array(templateSchema), templateSchema.transform((t) => [t])]), body);
    const row = rows.find((t) => t.name === input.name && t.language === input.language);
    return { status: row?.status ?? 'PENDING', category: row?.category ?? input.category, rejectedReason: row?.rejectedReason ?? null };
  }

  createTemplate = (input: TemplateInput) => this.submit('POST', '/v1/templates', input);
  updateTemplate = (input: TemplateInput) =>
    this.submit('PATCH', `/v1/templates/${encodeURIComponent(input.name)}?language=${encodeURIComponent(input.language)}`, input);

  async uploadFile({ filename, content, mimeType }: { filename: string; content: Buffer; mimeType: string }) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(content)], { type: mimeType }), filename);
    return (await this.call('POST', '/v1/files', z.object({ fileId: z.string() }), form)).fileId;
  }

  async send(m: TemplateMessage) {
    const data = await this.call('POST', '/v1/messages/send', z.object({ _id: z.string() }), {
      title: m.title.slice(0, 200), isSentToNow: true, template: m.template,
      recipients: [{
        to: m.to, variables: m.variables, reference: m.reference,
        ...(m.fileId ? { fileId: m.fileId } : {}), ...(m.headerVariable ? { headerVariable: m.headerVariable } : {}), ...(m.urlVariable ? { urlVariableValue: m.urlVariable } : {}),
      }],
    }, { 'Idempotency-Key': m.reference });
    return { providerMessageId: data._id };
  }

  async listWebhooks() {
    return (await this.call('GET', '/v1/webhooks', z.array(webhookSchema))).map((w) => ({ id: w._id, url: w.url, isActive: w.isActive }));
  }
  async createWebhook(url: string, events: string[]) {
    const created = await this.call('POST', '/v1/webhooks', z.object({ _id: z.string(), secret: z.string() }), { url, events });
    return { id: created._id, secret: created.secret };
  }
  async enableWebhook(id: string, events: string[]) {
    await this.call('PATCH', `/v1/webhooks/${encodeURIComponent(id)}`, z.unknown(), { isActive: true, events });
  }
  async deleteWebhook(id: string) {
    await this.call('DELETE', `/v1/webhooks/${encodeURIComponent(id)}`, z.unknown());
  }
}
