import 'server-only';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, lt, or } from 'drizzle-orm';
import { renderQuote, sellerSnapshot } from '@/modules/billing';
import { createWebCustomer, getBillingIdentity, listCustomerVehicles } from '@/modules/customers';
import { customerVehicles } from '@/modules/customers/infra/schema';
import { getVariantOptions } from '@/modules/catalog';
import { localDay } from '@/modules/garage';
import { appointments } from '@/modules/garage/infra/schema';
import { notify } from '@/modules/notifications';
import { recordRequestEvent } from '@/modules/requests';
import { customerRequests } from '@/modules/requests/infra/schema';
import { raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Transaction } from '@/platform/db/client';
import { contains } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { format, money } from '@/platform/money';
import { taxedTotal } from '@/platform/money/tax';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { checkToken, deriveToken } from '@/platform/security/derive';
import { nextNumber } from '@/platform/sequences';
import { getSetting, getVatRateBps } from '@/platform/settings';
import {
  checkLines, isExpired, LINE_TYPES, lineTotal, quantityHundredths, QUOTE_STATUSES, quoteTotals, REVISABLE,
  type DecisionChannel, type QuoteKind, type QuoteLineInput, type QuoteStatus,
} from '../domain/quotes';
import { quoteDecisions, quoteLines, quoteRevisions, quotes } from '../infra/schema';

type Quote = typeof quotes.$inferSelect;
type Revision = typeof quoteRevisions.$inferSelect;
export type QuoteAccess = { customerId: string | null; token: string | null };

export const quoteToken = (id: string) => deriveToken('quote', id);
export const quoteUrl = (q: { number: string; id: string }) => `${getEnv().APP_URL}/devis/${q.number}?t=${quoteToken(q.id)}`;

const dayFmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });
/** « 31 décembre 2026 » pour une date du calendrier (colonne `date`). */
export const formatValidUntil = (day: string) => dayFmt.format(new Date(`${day}T00:00:00Z`));
const today = () => localDay(new Date());

/** « 1,5 » → « 1.50 » : la forme stockée en base. */
function normalizeQuantity(quantity: string): string {
  const q = quantityHundredths(quantity);
  if (q === null) throw new AppError('VALIDATION_FAILED', 'Quantité invalide.');
  return `${q / 100n}.${(q % 100n).toString().padStart(2, '0')}`;
}

async function lockQuote(tx: Transaction, id: string) {
  const [row] = await tx.select().from(quotes).where(eq(quotes.id, id)).for('update');
  if (!row) throw new AppError('NOT_FOUND', 'Devis introuvable.');
  return row;
}

async function currentRevision(tx: Transaction, q: Quote): Promise<Revision> {
  const [rev] = await tx.select().from(quoteRevisions).where(eq(quoteRevisions.id, q.currentRevisionId!));
  if (!rev) throw new AppError('NOT_FOUND', 'Version du devis introuvable.');
  return rev;
}

function assertStatus(q: Quote, allowed: QuoteStatus[]) {
  if (!allowed.includes(q.status)) throw new AppError('PRECONDITION_FAILED', `Impossible : le devis est « ${QUOTE_STATUSES[q.status].toLowerCase()} ».`);
}

/** Valide et enregistre les lignes d'une version non figée, puis recalcule ses totaux. */
async function writeLines(tx: Transaction, revisionId: string, lines: QuoteLineInput[]) {
  const errors = checkLines(lines);
  const first = Object.entries(errors)[0];
  if (first) {
    throw new AppError('VALIDATION_FAILED', `Ligne ${Number(first[0]) + 1} : ${first[1]}.`, { fieldErrors: { lines: first[1] } });
  }
  const variantIds = lines.flatMap((l) => (l.variantId ? [l.variantId] : []));
  const known = await getVariantOptions(variantIds);
  if (variantIds.some((v) => !known.has(v))) throw new AppError('VALIDATION_FAILED', 'Article introuvable dans le catalogue.');
  const totals = quoteTotals(lines);
  if (totals.grandTotal < 0n) throw new AppError('VALIDATION_FAILED', 'La remise dépasse le montant du devis.', { fieldErrors: { lines: 'Remise trop élevée' } });

  await tx.delete(quoteLines).where(eq(quoteLines.revisionId, revisionId));
  if (lines.length) {
    await tx.insert(quoteLines).values(lines.map((l, position) => ({
      revisionId, position, lineType: l.lineType, description: l.description.trim(), quantity: normalizeQuantity(l.quantity),
      unitPrice: l.unitPrice, lineTotal: lineTotal(l), serviceId: l.lineType === 'part' ? null : l.serviceId, variantId: l.variantId,
    })));
  }
  // Lignes hors taxes : la TVA du moment s'ajoute (recalculée à l'envoi, puis figée avec la version).
  const taxRateBps = await getVatRateBps(tx);
  const taxed = taxedTotal(totals.grandTotal, taxRateBps);
  await tx.update(quoteRevisions).set({
    subtotalLabor: totals.labor, subtotalParts: totals.parts, subtotalFees: totals.fees, discountTotal: totals.discount, grandTotal: taxed.total,
    taxRateBps, taxTotal: taxed.tax, pricesIncludeTax: false,
  }).where(eq(quoteRevisions.id, revisionId));
  return { ...totals, grandTotal: taxed.total, taxTotal: taxed.tax };
}

function checkValidUntil(validUntil: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) throw new AppError('VALIDATION_FAILED', 'Date de validité invalide.', { fieldErrors: { validUntil: 'Date invalide' } });
  if (validUntil < today()) throw new AppError('VALIDATION_FAILED', 'La date de validité est déjà passée.', { fieldErrors: { validUntil: 'Date passée' } });
}

/* ---------- Création et brouillon ---------- */

export interface CreateQuoteInput {
  customerId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  customerVehicleId: string | null;
  vehicleText: string | null;
  kind: QuoteKind;
  requestId: string | null;
  appointmentId: string | null;
  validUntil: string;
  /** Lignes de départ (prestations du rendez-vous…), modifiables ensuite. */
  lines?: QuoteLineInput[];
}

/** Ouvre un devis en brouillon (version 1) pour un client existant ou de passage. */
export async function createQuote(actor: Actor, input: CreateQuoteInput): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'quotes.manage');
  checkValidUntil(input.validUntil);
  return getDb().transaction(async (tx) => {
    const identity = input.customerId ? await getBillingIdentity(tx, input.customerId) : null;
    if (input.customerId && !identity) throw new AppError('VALIDATION_FAILED', 'Client introuvable.');
    const contactName = input.contactName ?? identity?.companyName ?? identity?.name ?? null;
    if (!contactName) throw new AppError('VALIDATION_FAILED', 'Indiquez le nom du client.', { fieldErrors: { contactName: 'Nom obligatoire' } });
    const contactPhone = input.contactPhone ?? identity?.phone ?? null;
    const contactEmail = input.contactEmail ?? identity?.email ?? null;
    if (input.customerVehicleId) {
      const [vehicle] = await tx.select({ id: customerVehicles.id }).from(customerVehicles)
        .where(and(eq(customerVehicles.id, input.customerVehicleId), eq(customerVehicles.customerId, input.customerId ?? '')));
      if (!vehicle) throw new AppError('VALIDATION_FAILED', 'Véhicule introuvable pour ce client.');
    }
    if (!input.customerId && !contactPhone) {
      throw new AppError('VALIDATION_FAILED', 'Indiquez le téléphone du nouveau client.', { fieldErrors: { contactPhone: 'Téléphone obligatoire' } });
    }
    const customerId = input.customerId ?? await createWebCustomer(tx, { name: contactName, phone: contactPhone!, email: contactEmail });
    const number = await nextNumber(tx, 'DEV');
    const [quote] = await tx.insert(quotes).values({
      number, customerId, customerVehicleId: input.customerVehicleId, vehicleText: input.vehicleText, contactName, contactPhone, contactEmail,
      requestId: input.requestId, appointmentId: input.appointmentId, kind: input.kind, createdBy: actor.userId,
    }).returning();
    const [revision] = await tx.insert(quoteRevisions).values({ quoteId: quote!.id, revisionNumber: 1, validUntil: input.validUntil, createdBy: actor.userId })
      .returning({ id: quoteRevisions.id });
    await tx.update(quotes).set({ currentRevisionId: revision!.id }).where(eq(quotes.id, quote!.id));
    if (input.lines?.length) await writeLines(tx, revision!.id, input.lines);
    if (input.requestId) await recordRequestEvent(tx, input.requestId, `Devis ${number} ouvert.`, actor.userId);
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'quote.created', entityType: 'quote', entityId: quote!.id,
      after: { number, kind: input.kind, requestId: input.requestId, appointmentId: input.appointmentId },
    });
    return { id: quote!.id, number };
  });
}

export interface DraftInput {
  lines: QuoteLineInput[];
  validUntil: string;
  notesToCustomer: string | null;
}

/** Enregistre le brouillon : lignes, validité et message au client. */
export async function saveQuoteDraft(actor: Actor, id: string, input: DraftInput): Promise<void> {
  requirePermission(actor, 'quotes.manage');
  checkValidUntil(input.validUntil);
  await getDb().transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    assertStatus(q, ['draft']);
    const rev = await currentRevision(tx, q);
    await tx.update(quoteRevisions).set({ validUntil: input.validUntil, notesToCustomer: input.notesToCustomer }).where(eq(quoteRevisions.id, rev.id));
    const totals = await writeLines(tx, rev.id, input.lines);
    await tx.update(quotes).set({ updatedAt: new Date() }).where(eq(quotes.id, id));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'quote.draft_saved', entityType: 'quote', entityId: id,
      after: { revision: rev.revisionNumber, lines: input.lines.length, grandTotal: totals.grandTotal.toString() },
    });
  });
}

/** Envoie la version courante : elle est figée (coordonnées, taxe, lignes) et le client reçoit son lien. */
export async function sendQuote(actor: Actor, id: string): Promise<void> {
  requirePermission(actor, 'quotes.manage');
  await getDb().transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    assertStatus(q, ['draft']);
    const rev = await currentRevision(tx, q);
    const [lines] = await tx.select({ n: count() }).from(quoteLines).where(eq(quoteLines.revisionId, rev.id));
    if (!lines?.n) throw new AppError('PRECONDITION_FAILED', 'Ajoutez au moins une ligne avant d’envoyer le devis.');
    if (rev.validUntil < today()) throw new AppError('PRECONDITION_FAILED', 'La date de validité est passée : modifiez-la avant d’envoyer.');
    // Taux en vigueur à l'envoi, figé avec la version. Version antérieure saisie TTC : taxe extraite, total inchangé.
    const base = rev.subtotalLabor + rev.subtotalParts + rev.subtotalFees - rev.discountTotal;
    const taxRateBps = rev.pricesIncludeTax ? rev.taxRateBps : await getVatRateBps(tx);
    const taxed = taxedTotal(base, taxRateBps, rev.pricesIncludeTax);
    rev.grandTotal = taxed.total;
    const now = new Date();
    await tx.update(quoteRevisions).set({
      seller: await sellerSnapshot(tx), taxRateBps, taxTotal: taxed.tax, grandTotal: taxed.total, sentAt: now, frozenAt: now,
    }).where(eq(quoteRevisions.id, rev.id));
    await tx.update(quotes).set({ status: 'sent' }).where(eq(quotes.id, id));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'quote.sent', entityType: 'quote', entityId: id,
      after: { revision: rev.revisionNumber, grandTotal: rev.grandTotal.toString(), validUntil: rev.validUntil },
    });
    await notify(tx, {
      event: 'quote.sent', to: { email: q.contactEmail, phone: q.contactPhone, customerId: q.customerId }, dedupeKey: `quote:${rev.id}:sent`,
      attachment: { kind: 'quote', id: rev.id },
      data: { name: q.contactName, number: q.number, total: format(money(rev.grandTotal)), validUntil: formatValidUntil(rev.validUntil), url: quoteUrl(q) },
    });
  });
}

/** Prépare une nouvelle version à partir de la dernière envoyée (après refus, expiration ou demande de changement). */
export async function reviseQuote(actor: Actor, id: string): Promise<void> {
  requirePermission(actor, 'quotes.manage');
  await getDb().transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    assertStatus(q, REVISABLE);
    const rev = await currentRevision(tx, q);
    const validUntil = rev.validUntil >= today() ? rev.validUntil : today();
    const [next] = await tx.insert(quoteRevisions).values({
      quoteId: id, revisionNumber: rev.revisionNumber + 1, validUntil, notesToCustomer: rev.notesToCustomer, createdBy: actor.userId,
    }).returning({ id: quoteRevisions.id });
    const lines = await tx.select().from(quoteLines).where(eq(quoteLines.revisionId, rev.id)).orderBy(asc(quoteLines.position));
    await writeLines(tx, next!.id, lines.map((l) => ({
      lineType: l.lineType, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, serviceId: l.serviceId, variantId: l.variantId,
    })));
    await tx.update(quotes).set({ status: 'draft', currentRevisionId: next!.id }).where(eq(quotes.id, id));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'quote.revised', entityType: 'quote', entityId: id,
      before: { status: q.status, revision: rev.revisionNumber }, after: { revision: rev.revisionNumber + 1 },
    });
  });
}

/** Annule un devis qui n'a pas encore donné lieu à des travaux. */
export async function cancelQuote(actor: Actor, id: string, reason: string): Promise<void> {
  requirePermission(actor, 'quotes.manage');
  await getDb().transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    assertStatus(q, ['draft', 'sent', 'accepted', 'rejected', 'expired']);
    await tx.update(quotes).set({ status: 'cancelled' }).where(eq(quotes.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'quote.cancelled', entityType: 'quote', entityId: id, before: { status: q.status }, reason });
  });
}

/* ---------- Décision du client ---------- */

const DECISION_LABELS = { accepted: 'accepté', rejected: 'refusé' } as const;

async function decide(
  tx: Transaction, q: Quote, decision: 'accepted' | 'rejected', channel: DecisionChannel,
  by: { userId: string | null; comment: string | null; ip: string | null },
) {
  if (q.status !== 'sent') throw new AppError('PRECONDITION_FAILED', `Ce devis n’attend pas de réponse (« ${QUOTE_STATUSES[q.status].toLowerCase()} »).`);
  const rev = await currentRevision(tx, q);
  if (!rev.frozenAt) throw new AppError('PRECONDITION_FAILED', 'Ce devis n’a pas été envoyé.');
  if (decision === 'accepted' && isExpired(rev.validUntil, today())) {
    throw new AppError('PRECONDITION_FAILED', 'Ce devis a expiré. Le garage doit vous en adresser une nouvelle version.');
  }
  await tx.insert(quoteDecisions).values({ quoteId: q.id, revisionId: rev.id, decision, channel, recordedBy: by.userId, comment: by.comment, ip: by.ip });
  await tx.update(quotes).set({ status: decision, acceptedRevisionId: decision === 'accepted' ? rev.id : null }).where(eq(quotes.id, q.id));
  await recordAudit(tx, {
    actor: by.userId ? { type: 'user', userId: by.userId } : { type: 'system' }, action: `quote.${decision}`, entityType: 'quote', entityId: q.id,
    after: { revision: rev.revisionNumber, channel, comment: by.comment },
  });
  await notify(tx, {
    event: 'quote.decided', to: { email: q.contactEmail, phone: q.contactPhone, customerId: q.customerId }, channels: ['email'],
    dedupeKey: `quote:${rev.id}:decided`, data: { name: q.contactName, number: q.number, decision: DECISION_LABELS[decision] },
  });
  if (channel === 'online') {
    await raiseAlert(tx, {
      kind: 'quote', permission: 'quotes.manage', url: `/admin/devis/${q.id}`,
      title: `Devis ${q.number} ${DECISION_LABELS[decision]}`, body: q.contactName,
    });
    const team = await getSetting('contact.email', tx);
    if (team) {
      await notify(tx, {
        event: 'quote.staff_alert', to: { email: team }, channels: ['email'], dedupeKey: `quote:${rev.id}:staff`,
        data: { number: q.number, name: q.contactName, decision: DECISION_LABELS[decision], url: `${getEnv().APP_URL}/admin/devis/${q.id}` },
      });
    }
  }
}

const isOwner = (q: Quote, access: QuoteAccess) =>
  (access.customerId !== null && q.customerId === access.customerId) || checkToken('quote', q.id, access.token);

/** Réponse en ligne, depuis le lien reçu ou l'espace client. */
export async function decideQuoteOnline(number: string, access: QuoteAccess, decision: 'accepted' | 'rejected', comment: string | null, ip: string | null): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.number, number.toUpperCase())).for('update');
    if (!q || !isOwner(q, access)) throw new AppError('NOT_FOUND', 'Devis introuvable.');
    await decide(tx, q, decision, 'online', { userId: null, comment, ip });
  });
}

/** Accord ou refus donné au comptoir ou par téléphone, enregistré par l'équipe. */
export async function recordQuoteDecision(
  actor: Actor, id: string, decision: 'accepted' | 'rejected', channel: Exclude<DecisionChannel, 'online'>, comment: string | null,
): Promise<void> {
  requirePermission(actor, 'quotes.manage');
  await getDb().transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    await decide(tx, q, decision, channel, { userId: actor.userId, comment, ip: null });
  });
}

/** Passe « expiré » les devis envoyés dont la validité est dépassée (tâche quotidienne). */
export async function expireQuotes(now = new Date()): Promise<number> {
  return getDb().transaction(async (tx) => {
    const due = await tx.select({ id: quotes.id }).from(quotes)
      .innerJoin(quoteRevisions, eq(quoteRevisions.id, quotes.currentRevisionId))
      .where(and(eq(quotes.status, 'sent'), lt(quoteRevisions.validUntil, localDay(now))))
      .for('update', { of: quotes, skipLocked: true });
    if (!due.length) return 0;
    await tx.update(quotes).set({ status: 'expired' }).where(inArray(quotes.id, due.map((d) => d.id)));
    for (const d of due) await recordAudit(tx, { actor: { type: 'system' }, action: 'quote.expired', entityType: 'quote', entityId: d.id });
    return due.length;
  });
}

/* ---------- Lecture ---------- */

export const QUOTE_VIEWS = { ouverts: 'En cours', brouillons: 'Brouillons', envoyes: 'En attente de réponse', acceptes: 'Acceptés', tous: 'Tous' } as const;
export type QuoteView = keyof typeof QUOTE_VIEWS;

export async function listQuotes(actor: Actor, { view = 'ouverts', q, page = 1, pageSize = 30 }: { view?: QuoteView; q?: string; page?: number; pageSize?: number }) {
  requirePermission(actor, 'quotes.read');
  const term = q?.trim();
  const where = and(
    {
      ouverts: inArray(quotes.status, ['draft', 'sent', 'accepted']), brouillons: eq(quotes.status, 'draft'),
      envoyes: eq(quotes.status, 'sent'), acceptes: eq(quotes.status, 'accepted'), tous: undefined,
    }[view],
    term ? or(ilike(quotes.number, contains(term)), ilike(quotes.contactName, contains(term)), ilike(quotes.contactPhone, contains(term.replace(/\s/g, ''))), ilike(quotes.vehicleText, contains(term))) : undefined,
  );
  const db = getDb();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: quotes.id, number: quotes.number, status: quotes.status, kind: quotes.kind, contactName: quotes.contactName, contactPhone: quotes.contactPhone,
      vehicleText: quotes.vehicleText, updatedAt: quotes.updatedAt, revisionNumber: quoteRevisions.revisionNumber, grandTotal: quoteRevisions.grandTotal,
      validUntil: quoteRevisions.validUntil, sentAt: quoteRevisions.sentAt,
    }).from(quotes).innerJoin(quoteRevisions, eq(quoteRevisions.id, quotes.currentRevisionId)).where(where)
      .orderBy(desc(quotes.updatedAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(quotes).where(where),
  ]);
  return { rows, total: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize) };
}

/** Devis en attente d'une action de l'équipe : brouillons à terminer et devis acceptés. */
export async function countQuotesToHandle(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(quotes).where(inArray(quotes.status, ['draft', 'accepted']));
  return row?.n ?? 0;
}

async function vehicleLabel(q: Quote) {
  if (!q.customerVehicleId) return q.vehicleText;
  const vehicle = (await listCustomerVehicles(q.customerId)).find((v) => v.id === q.customerVehicleId);
  return vehicle ? [vehicle.nickname, vehicle.label, vehicle.registrationPlate].filter(Boolean).join(' · ') : q.vehicleText;
}

const linesOf = (revisionId: string) => getDb().select().from(quoteLines).where(eq(quoteLines.revisionId, revisionId)).orderBy(asc(quoteLines.position));

export async function getQuote(actor: Actor, id: string) {
  requirePermission(actor, 'quotes.read');
  const db = getDb();
  const [q] = await db.select().from(quotes).where(eq(quotes.id, id));
  if (!q) return null;
  const revisions = await db.select().from(quoteRevisions).where(eq(quoteRevisions.quoteId, id)).orderBy(desc(quoteRevisions.revisionNumber));
  const current = revisions.find((r) => r.id === q.currentRevisionId)!;
  const decisions = await db.select().from(quoteDecisions).where(eq(quoteDecisions.quoteId, id)).orderBy(desc(quoteDecisions.decidedAt));
  const [request] = q.requestId ? await db.select({ number: customerRequests.number }).from(customerRequests).where(eq(customerRequests.id, q.requestId)) : [];
  const [appointment] = q.appointmentId ? await db.select({ number: appointments.number }).from(appointments).where(eq(appointments.id, q.appointmentId)) : [];
  return {
    ...q, vehicleLabel: await vehicleLabel(q), current, lines: await linesOf(current.id), revisions, decisions,
    requestNumber: request?.number ?? null, appointmentNumber: appointment?.number ?? null, url: quoteUrl(q),
  };
}

/** Accès client : propriétaire connecté ou lien reçu. Seules les versions envoyées sont visibles. */
export async function getQuoteForCustomer(number: string, access: QuoteAccess) {
  const db = getDb();
  const [q] = await db.select().from(quotes).where(eq(quotes.number, number.toUpperCase()));
  if (!q || !isOwner(q, access)) return null;
  const [revision] = await db.select().from(quoteRevisions)
    .where(and(eq(quoteRevisions.quoteId, q.id), isNotNull(quoteRevisions.frozenAt))).orderBy(desc(quoteRevisions.revisionNumber)).limit(1);
  if (!revision) return null;
  const superseded = revision.id !== q.currentRevisionId;
  const expired = isExpired(revision.validUntil, today());
  return {
    id: q.id, number: q.number, status: q.status, contactName: q.contactName, vehicleLabel: await vehicleLabel(q), kind: q.kind,
    revision, lines: await linesOf(revision.id), token: quoteToken(q.id), superseded, expired,
    canDecide: q.status === 'sent' && !superseded && !expired,
  };
}

export async function listCustomerQuotes(customerId: string) {
  return getDb().selectDistinctOn([quotes.id], {
    id: quotes.id, number: quotes.number, status: quotes.status, vehicleText: quotes.vehicleText, grandTotal: quoteRevisions.grandTotal,
    validUntil: quoteRevisions.validUntil, sentAt: quoteRevisions.sentAt,
  }).from(quotes).innerJoin(quoteRevisions, and(eq(quoteRevisions.quoteId, quotes.id), isNotNull(quoteRevisions.frozenAt)))
    .where(eq(quotes.customerId, customerId)).orderBy(quotes.id, desc(quoteRevisions.revisionNumber))
    .then((rows) => rows.sort((a, b) => (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0)));
}

/* ---------- PDF ---------- */

/**
 * PDF d'une version. Le personnel (`quotes.read`) voit aussi les brouillons ;
 * le client, propriétaire ou porteur du lien, seulement les versions envoyées.
 */
export async function renderQuoteRevision(revisionId: string, access: { staff: boolean } & QuoteAccess): Promise<{ filename: string; pdf: Buffer } | null> {
  const db = getDb();
  const [row] = await db.select({ q: quotes, r: quoteRevisions }).from(quoteRevisions).innerJoin(quotes, eq(quotes.id, quoteRevisions.quoteId)).where(eq(quoteRevisions.id, revisionId));
  if (!row) return null;
  const { q, r } = row;
  if (!access.staff && (!r.frozenAt || !isOwner(q, access))) return null;
  const lines = await linesOf(r.id);
  const pdf = await renderQuote({
    number: q.number, revisionNumber: r.revisionNumber, issuedAt: r.sentAt ?? r.createdAt, validUntil: new Date(`${r.validUntil}T12:00:00Z`),
    draft: !r.frozenAt, seller: r.seller ?? await sellerSnapshot(), customer: { name: q.contactName, phone: q.contactPhone, email: q.contactEmail },
    vehicle: await vehicleLabel(q),
    lines: lines.map((l) => ({ typeLabel: LINE_TYPES[l.lineType], description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
    subtotalLabor: r.subtotalLabor, subtotalParts: r.subtotalParts, subtotalFees: r.subtotalFees, discountTotal: r.discountTotal, grandTotal: r.grandTotal,
    taxRateBps: r.taxRateBps, taxTotal: r.taxTotal, pricesIncludeTax: r.pricesIncludeTax, notesToCustomer: r.notesToCustomer,
  });
  return { filename: `${q.number}${r.revisionNumber > 1 ? `-v${r.revisionNumber}` : ''}.pdf`, pdf };
}

/* ---------- Lien avec l'atelier ---------- */

/** Statut d'un devis, lu dans la transaction de l'appelant (atelier). */
export async function quoteStatus(executor: Transaction, quoteId: string): Promise<QuoteStatus | null> {
  const [row] = await executor.select({ status: quotes.status }).from(quotes).where(eq(quotes.id, quoteId));
  return row?.status ?? null;
}

/**
 * Transforme un devis accepté en travaux, dans la transaction de l'atelier : statut « transformé »,
 * renvoie les coordonnées et les lignes de la version acceptée. Refuse tout autre état.
 */
export async function convertAcceptedQuote(tx: Transaction, quoteId: string, by: string | null) {
  const q = await lockQuote(tx, quoteId);
  if (q.status !== 'accepted' || !q.acceptedRevisionId) throw new AppError('PRECONDITION_FAILED', `Le devis ${q.number} n’est pas accepté.`);
  await tx.update(quotes).set({ status: 'converted' }).where(eq(quotes.id, quoteId));
  await recordAudit(tx, { actor: by ? { type: 'user', userId: by } : { type: 'system' }, action: 'quote.converted', entityType: 'quote', entityId: quoteId });
  const lines = await tx.select().from(quoteLines).where(eq(quoteLines.revisionId, q.acceptedRevisionId)).orderBy(asc(quoteLines.position));
  return { quote: q, revisionId: q.acceptedRevisionId, lines };
}
