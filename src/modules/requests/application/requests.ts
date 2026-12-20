import 'server-only';
import { and, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { products } from '@/modules/catalog/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { getMedia, storeImages } from '@/modules/media';
import { notify } from '@/modules/notifications';
import { alertPerson, raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Transaction } from '@/platform/db/client';
import { contains } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor, type Permission } from '@/platform/rbac';
import { nextNumber } from '@/platform/sequences';
import { getSetting } from '@/platform/settings';
import { customerRequestEvents, customerRequestPhotos, customerRequests } from '../infra/schema';

export type RequestType = 'contact' | 'part_search' | 'product_question' | 'workshop_quote';
export type RequestStatus = 'new' | 'in_progress' | 'answered' | 'closed';
export const REQUEST_TYPES: Record<RequestType, string> = { contact: 'Contact', part_search: 'Pièce introuvable', product_question: 'Question produit', workshop_quote: 'Demande de devis atelier' };
export const REQUEST_STATUSES: Record<RequestStatus, string> = { new: 'Nouvelle', in_progress: 'En cours', answered: 'Répondue', closed: 'Clôturée' };

/** Métier alerté : les pièces pour les ventes, l'atelier pour le garage. Un simple contact alerte les deux. */
const CONCERNS: Partial<Record<RequestType, Permission>> = { part_search: 'orders.manage', product_question: 'orders.manage', workshop_quote: 'quotes.manage' };

export interface RequestInput {
  type: RequestType; name: string; phone: string | null; email: string | null; customerId: string | null; subject: string | null; message: string;
  vehicle: string | null; reference: string | null; productId: string | null;
}

/** Enregistre une demande, accuse réception au client et alerte l'équipe. Renvoie le numéro de demande. */
export async function submitRequest(input: RequestInput, photos: unknown[] = []): Promise<string> {
  if (!input.phone && !input.email) {
    throw new AppError('VALIDATION_FAILED', 'Indiquez un téléphone ou un e-mail pour recevoir la réponse.', { fieldErrors: { phone: 'Téléphone ou e-mail obligatoire' } });
  }
  const stored = input.type === 'part_search' || input.type === 'workshop_quote' ? await storeImages(photos, 'demandes', null, 5) : [];
  return getDb().transaction(async (tx) => {
    const number = await nextNumber(tx, 'DEM');
    const [row] = await tx.insert(customerRequests).values({ ...input, number }).returning({ id: customerRequests.id });
    if (stored.length) await tx.insert(customerRequestPhotos).values(stored.map((m) => ({ requestId: row!.id, mediaId: m.id })));
    await notify(tx, { event: 'request.received', to: { email: input.email, phone: input.phone, customerId: input.customerId }, data: { name: input.name, number }, dedupeKey: `request:${row!.id}:received` });
    await raiseAlert(tx, {
      kind: 'request', permission: 'requests.manage', alsoRequires: CONCERNS[input.type], url: `/admin/demandes/${row!.id}`,
      title: `${REQUEST_TYPES[input.type]} ${number}`, body: input.name,
    });
    const team = await getSetting('contact.email', tx);
    if (team) {
      await notify(tx, {
        event: 'request.staff_alert', to: { email: team }, channels: ['email'], dedupeKey: `request:${row!.id}:staff`,
        data: { number, type: REQUEST_TYPES[input.type], name: input.name, url: `${getEnv().APP_URL}/admin/demandes/${row!.id}` },
      });
    }
    return number;
  });
}

export async function listRequests(actor: Actor, { status, type, q, page = 1, pageSize = 30 }: { status?: RequestStatus | 'open'; type?: RequestType; q?: string; page?: number; pageSize?: number }) {
  requirePermission(actor, 'requests.manage');
  const where = and(
    status === 'open' ? inArray(customerRequests.status, ['new', 'in_progress']) : status ? eq(customerRequests.status, status) : undefined,
    type ? eq(customerRequests.type, type) : undefined,
    q ? or(ilike(customerRequests.number, contains(q)), ilike(customerRequests.name, contains(q)), ilike(customerRequests.phone, contains(q.replace(/\s/g, ''))), ilike(customerRequests.reference, contains(q))) : undefined,
  );
  const db = getDb();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: customerRequests.id, number: customerRequests.number, type: customerRequests.type, status: customerRequests.status, name: customerRequests.name,
      phone: customerRequests.phone, subject: customerRequests.subject, reference: customerRequests.reference, createdAt: customerRequests.createdAt, assignee: users.name,
      photos: sql<number>`(select count(*)::int from customer_request_photos p where p.request_id = "customer_requests"."id")`,
    }).from(customerRequests).leftJoin(users, eq(users.id, customerRequests.assignedTo)).where(where)
      .orderBy(desc(customerRequests.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(customerRequests).where(where),
  ]);
  return { rows, total: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize) };
}

export async function countOpenRequests(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(customerRequests).where(eq(customerRequests.status, 'new'));
  return row?.n ?? 0;
}

export async function getRequest(actor: Actor, id: string) {
  requirePermission(actor, 'requests.manage');
  const db = getDb();
  const [row] = await db.select({ request: customerRequests, product: products.name, productSlug: products.slug, assignee: users.name }).from(customerRequests)
    .leftJoin(products, eq(products.id, customerRequests.productId)).leftJoin(users, eq(users.id, customerRequests.assignedTo))
    .where(eq(customerRequests.id, id));
  if (!row) return null;
  const [photos, events] = await Promise.all([
    db.select({ mediaId: customerRequestPhotos.mediaId }).from(customerRequestPhotos).where(eq(customerRequestPhotos.requestId, id)),
    db.select({ id: customerRequestEvents.id, kind: customerRequestEvents.kind, body: customerRequestEvents.body, createdAt: customerRequestEvents.createdAt, author: users.name })
      .from(customerRequestEvents).leftJoin(users, eq(users.id, customerRequestEvents.authorId))
      .where(eq(customerRequestEvents.requestId, id)).orderBy(desc(customerRequestEvents.createdAt)),
  ]);
  const media = await getMedia(photos.map((p) => p.mediaId));
  return { ...row.request, product: row.product, productSlug: row.productSlug, assignee: row.assignee, photos: [...media.values()], events };
}

async function loadForUpdate(tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0], id: string) {
  const [row] = await tx.select().from(customerRequests).where(eq(customerRequests.id, id)).for('update');
  if (!row) throw new AppError('NOT_FOUND', 'Demande introuvable.');
  return row;
}

export async function updateRequest(actor: Actor, id: string, input: { status: RequestStatus; assignedTo: string | null }) {
  requirePermission(actor, 'requests.manage');
  await getDb().transaction(async (tx) => {
    const before = await loadForUpdate(tx, id);
    await tx.update(customerRequests).set({ status: input.status, assignedTo: input.assignedTo, closedAt: input.status === 'closed' ? (before.closedAt ?? new Date()) : null })
      .where(eq(customerRequests.id, id));
    if (before.status !== input.status) {
      await tx.insert(customerRequestEvents).values({ requestId: id, kind: 'status', authorId: actor.userId, body: `${REQUEST_STATUSES[before.status]} → ${REQUEST_STATUSES[input.status]}` });
    }
    if (input.assignedTo && input.assignedTo !== before.assignedTo) {
      await alertPerson(tx, input.assignedTo, actor, {
        kind: 'request', url: `/admin/demandes/${id}`, title: `Demande ${before.number} à suivre`, body: `${before.name} · confiée par ${actor.name}`,
      });
    }
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'request.updated', entityType: 'customer_request', entityId: id, before: { status: before.status, assignedTo: before.assignedTo }, after: input });
  });
}

export async function addRequestNote(actor: Actor, id: string, body: string) {
  requirePermission(actor, 'requests.manage');
  await getDb().transaction(async (tx) => {
    const request = await loadForUpdate(tx, id);
    await tx.insert(customerRequestEvents).values({ requestId: id, kind: 'note', authorId: actor.userId, body });
    if (request.status === 'new') await tx.update(customerRequests).set({ status: 'in_progress' }).where(eq(customerRequests.id, id));
  });
}

/** Répond au client par e-mail et/ou SMS selon les coordonnées laissées ; la demande passe « répondue ». */
export async function replyToRequest(actor: Actor, id: string, message: string) {
  requirePermission(actor, 'requests.manage');
  await getDb().transaction(async (tx) => {
    const request = await loadForUpdate(tx, id);
    const [event] = await tx.insert(customerRequestEvents).values({ requestId: id, kind: 'reply', authorId: actor.userId, body: message }).returning({ id: customerRequestEvents.id });
    await tx.update(customerRequests).set({ status: 'answered', answeredAt: new Date() }).where(eq(customerRequests.id, id));
    await notify(tx, {
      event: 'request.answered', to: { email: request.email, phone: request.phone, customerId: request.customerId },
      data: { name: request.name, number: request.number, message }, dedupeKey: `request:${id}:reply:${event!.id}`,
    });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'request.answered', entityType: 'customer_request', entityId: id });
  });
}

/**
 * Trace dans le fil d'une demande une action menée ailleurs (devis établi…), dans la transaction appelante.
 * Une demande nouvelle passe « en cours ».
 */
export async function recordRequestEvent(tx: Transaction, requestId: string, body: string, authorId: string | null) {
  const [request] = await tx.select({ status: customerRequests.status }).from(customerRequests).where(eq(customerRequests.id, requestId)).for('update');
  if (!request) throw new AppError('NOT_FOUND', 'Demande introuvable.');
  await tx.insert(customerRequestEvents).values({ requestId, kind: 'note', authorId, body });
  if (request.status === 'new') await tx.update(customerRequests).set({ status: 'in_progress' }).where(eq(customerRequests.id, requestId));
}
