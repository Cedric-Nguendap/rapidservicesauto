import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, localDay } from '@/modules/garage';
import { getRequest, submitRequest } from '@/modules/requests';
import { getDb } from '@/platform/db/client';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { quoteDecisions, quoteLines, quoteRevisions, quotes } from './infra/schema';
import {
  cancelQuote, createQuote, decideQuoteOnline, expireQuotes, getQuote, getQuoteForCustomer, listCustomerQuotes, listQuotes, recordQuoteDecision,
  renderQuoteRevision, reviseQuote, saveQuoteDraft, sendQuote, type QuoteLineInput,
} from './index';

const root = systemActor('test');
const viewer: Actor = { type: 'user', userId: null as unknown as string, name: 'Lecteur', isStaff: true, permissions: new Set(['quotes.read']) };
const today = localDay(new Date());
const in15 = addDays(today, 15);

const line = (over: Partial<QuoteLineInput> = {}): QuoteLineInput => ({
  lineType: 'labor', description: 'Main-d’œuvre test', quantity: '1', unitPrice: 10_000n, serviceId: null, variantId: null, ...over,
});
const LINES = [
  line({ quantity: '1,5' }), // 15 000
  line({ lineType: 'part', description: 'Plaquettes test', quantity: '2', unitPrice: 12_500n }), // 25 000
  line({ lineType: 'discount', description: 'Geste commercial', unitPrice: 5_000n }), // −5 000
];

const walkIn = (over: Record<string, unknown> = {}) => ({
  customerId: null, contactName: 'Client devis test', contactPhone: '+241 77 00 11 22', contactEmail: 'devis-test@example.invalid',
  customerVehicleId: null, vehicleText: 'Toyota Hilux 2018', kind: 'workshop' as const, requestId: null, appointmentId: null, validUntil: in15, ...over,
});

beforeAll(async () => {
  await updateSetting('billing.vat_enabled', true, toAuditActor(root));
  await updateSetting('billing.vat_rate', 18, toAuditActor(root));
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['billing.vat_enabled', 'billing.vat_rate']));
});

describe('création et brouillon', () => {
  it('refuse une validité passée, un client de passage sans téléphone et un lecteur', async () => {
    await expect(createQuote(root, walkIn({ validUntil: addDays(today, -1) }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(createQuote(root, walkIn({ contactPhone: null }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(createQuote(viewer, walkIn())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('calcule les totaux hors taxes, ajoute la TVA, et signale la ligne invalide', async () => {
    const { id, number } = await createQuote(root, walkIn());
    expect(number).toMatch(/^DEV-\d{4}-\d{6}$/);
    await saveQuoteDraft(root, id, { lines: LINES, validUntil: in15, notesToCustomer: 'Pièces disponibles sous 48 h.' });
    const q = (await getQuote(root, id))!;
    expect(q.status).toBe('draft');
    // 35 000 HT + TVA 18 % (6 300) = 41 300 TTC.
    expect(q.current).toMatchObject({ subtotalLabor: 15_000n, subtotalParts: 25_000n, discountTotal: 5_000n, grandTotal: 41_300n, taxTotal: 6_300n, taxRateBps: 1800, pricesIncludeTax: false });
    expect(q.lines.map((l) => [l.quantity, l.lineTotal])).toEqual([['1.50', 15_000n], ['2.00', 25_000n], ['1.00', -5_000n]]);

    await expect(saveQuoteDraft(root, id, { lines: [line(), line({ description: ' ' })], validUntil: in15, notesToCustomer: null }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', message: expect.stringContaining('Ligne 2') });
    await expect(saveQuoteDraft(root, id, { lines: [line({ lineType: 'discount', unitPrice: 50_000n })], validUntil: in15, notesToCustomer: null }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('trace le devis dans la demande d’origine', async () => {
    const requestNumber = await submitRequest({
      type: 'workshop_quote', name: 'Client demande test', phone: '+241 77 99 88 77', email: null, customerId: null, subject: 'Freins',
      message: 'Bruit au freinage', vehicle: 'Hilux', reference: null, productId: null,
    });
    const [request] = await getDb().execute<{ id: string }>(`select id from customer_requests where number = '${requestNumber}'`).then((r) => r.rows);
    const { number } = await createQuote(root, walkIn({ requestId: request!.id }));
    const detail = (await getRequest(root, request!.id))!;
    expect(detail.status).toBe('in_progress');
    expect(detail.events[0]?.body).toBe(`Devis ${number} ouvert.`);
  });
});

describe('envoi, versions et décisions', () => {
  let id: string;
  let number: string;

  beforeAll(async () => {
    ({ id, number } = await createQuote(root, walkIn()));
  });

  it('refuse d’envoyer un devis vide, puis fige la version envoyée', async () => {
    await expect(sendQuote(root, id)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await saveQuoteDraft(root, id, { lines: LINES, validUntil: in15, notesToCustomer: null });
    await sendQuote(root, id);
    const q = (await getQuote(root, id))!;
    expect(q.status).toBe('sent');
    expect(q.current.frozenAt).toBeInstanceOf(Date);
    expect(q.current.seller?.legalName).toBeTruthy();
    expect(q.current).toMatchObject({ grandTotal: 41_300n, taxTotal: 6_300n, taxRateBps: 1800 });

    await expect(saveQuoteDraft(root, id, { lines: LINES, validUntil: in15, notesToCustomer: null })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    // La base elle-même refuse toute modification d'une version figée.
    await expect(getDb().update(quoteRevisions).set({ grandTotal: 1n, subtotalLabor: 1n, subtotalParts: 0n, discountTotal: 0n }).where(eq(quoteRevisions.id, q.current.id))).rejects.toThrow();
    await expect(getDb().update(quoteLines).set({ description: 'x' }).where(eq(quoteLines.revisionId, q.current.id))).rejects.toThrow();
    await expect(getDb().insert(quoteLines).values({ revisionId: q.current.id, lineType: 'fee', description: 'x', quantity: '1', unitPrice: 1n, lineTotal: 1n, position: 9 })).rejects.toThrow();
  });

  it('le client consulte avec son lien, pas sans', async () => {
    const q = (await getQuote(root, id))!;
    const token = new URL(q.url).searchParams.get('t');
    expect(await getQuoteForCustomer(number, { customerId: null, token: 'faux' })).toBeNull();
    const seen = (await getQuoteForCustomer(number, { customerId: null, token }))!;
    expect(seen).toMatchObject({ canDecide: true, superseded: false });
    expect(seen.lines).toHaveLength(3);
    expect(await listCustomerQuotes(q.customerId)).toHaveLength(1);
  });

  it('refus en ligne, nouvelle version, accord au comptoir', async () => {
    const token = new URL((await getQuote(root, id))!.url).searchParams.get('t');
    await decideQuoteOnline(number, { customerId: null, token }, 'rejected', 'Trop cher', '127.0.0.1');
    await expect(decideQuoteOnline(number, { customerId: null, token }, 'accepted', null, null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    await reviseQuote(root, id);
    let q = (await getQuote(root, id))!;
    expect(q).toMatchObject({ status: 'draft' });
    expect(q.current.revisionNumber).toBe(2);
    expect(q.lines).toHaveLength(3);
    // Tant que la v2 n'est pas envoyée, le client voit la v1, sans pouvoir y répondre.
    expect(await getQuoteForCustomer(number, { customerId: null, token })).toMatchObject({ superseded: true, canDecide: false });

    await saveQuoteDraft(root, id, { lines: LINES.slice(0, 2), validUntil: in15, notesToCustomer: null });
    await sendQuote(root, id);
    await recordQuoteDecision(root, id, 'accepted', 'counter', 'Accord signé au comptoir');
    q = (await getQuote(root, id))!;
    expect(q.status).toBe('accepted');
    expect(q.acceptedRevisionId).toBe(q.current.id);
    expect(q.current.grandTotal).toBe(47_200n); // 40 000 HT + 7 200 de TVA
    const decisions = await getDb().select().from(quoteDecisions).where(eq(quoteDecisions.quoteId, id));
    expect(decisions.map((d) => `${d.decision}/${d.channel}`).sort()).toEqual(['accepted/counter', 'rejected/online']);
  });

  it('PDF : brouillon pour l’équipe seulement, version envoyée pour le client', async () => {
    const q = (await getQuote(root, id))!;
    const token = new URL(q.url).searchParams.get('t');
    const pdf = await renderQuoteRevision(q.current.id, { staff: false, customerId: null, token });
    expect(pdf?.filename).toBe(`${number}-v2.pdf`);
    expect(pdf?.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(await renderQuoteRevision(q.current.id, { staff: false, customerId: null, token: null })).toBeNull();

    const draft = await createQuote(root, walkIn());
    const draftRev = (await getQuote(root, draft.id))!.current.id;
    expect(await renderQuoteRevision(draftRev, { staff: false, customerId: null, token: null })).toBeNull();
    expect((await renderQuoteRevision(draftRev, { staff: true, customerId: null, token: null }))?.pdf.length).toBeGreaterThan(1000);
    await cancelQuote(root, draft.id, 'Doublon');
    expect((await getQuote(root, draft.id))?.status).toBe('cancelled');
  });
});

describe('expiration', () => {
  it('passe « expiré » les devis envoyés hors validité, et seulement eux', async () => {
    const { id, number } = await createQuote(root, walkIn({ validUntil: today }));
    await saveQuoteDraft(root, id, { lines: [line()], validUntil: today, notesToCustomer: null });
    await sendQuote(root, id);
    const draft = await createQuote(root, walkIn({ validUntil: today }));
    expect(await expireQuotes(new Date())).toBe(0);
    expect(await expireQuotes(new Date(Date.now() + 2 * 86_400_000))).toBeGreaterThanOrEqual(1);
    expect((await getQuote(root, id))?.status).toBe('expired');
    expect((await getQuote(root, draft.id))?.status).toBe('draft');
    const token = new URL((await getQuote(root, id))!.url).searchParams.get('t');
    await expect(decideQuoteOnline(number, { customerId: null, token }, 'accepted', null, null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    const { rows } = await listQuotes(root, { view: 'tous', q: number });
    expect(rows).toHaveLength(1);
    expect(await getDb().select({ id: quotes.id }).from(quotes).where(eq(quotes.status, 'expired'))).not.toHaveLength(0);
  });
});
