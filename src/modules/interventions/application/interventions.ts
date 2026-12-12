import 'server-only';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { interventionInvoice } from '@/modules/billing';
import { createWebCustomer, getBillingIdentity, listCustomerVehicles } from '@/modules/customers';
import { customerVehicles } from '@/modules/customers/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { listStaffWithPermission } from '@/modules/identity';
import { getMedia, storeImages } from '@/modules/media';
import { notify } from '@/modules/notifications';
import { convertAcceptedQuote, quoteStatus } from '@/modules/quotes';
import { quotes } from '@/modules/quotes/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { contains, pgErrorCode } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { can, requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { checkToken, deriveToken } from '@/platform/security/derive';
import { nextNumber } from '@/platform/sequences';
import {
  approvalGate, canMove, CUSTOMER_PHASES, mechanicCanMove, minutesBetween, NOTIFIED_PHASES, OPEN_PHASES, PHASES, type Phase,
} from '../domain/interventions';
import {
  interventionAssignments, interventionMedia, interventionNotes, interventionPhaseHistory, interventions, interventionTasks, interventionTimeEntries,
} from '../infra/schema';

type Intervention = typeof interventions.$inferSelect;
export type InterventionAccess = { customerId: string | null; token: string | null };
type TaskStatus = typeof interventionTasks.$inferSelect.status;

export const interventionToken = (id: string) => deriveToken('intervention', id);
export const interventionUrl = (i: { number: string; id: string }) => `${getEnv().APP_URL}/interventions/${i.number}?t=${interventionToken(i.id)}`;

const isManager = (actor: Actor) => can(actor, 'interventions.manage');

function requireWorkshop(actor: Actor) {
  requirePermission(actor, 'interventions.manage', 'interventions.assigned');
}

/** Un mécanicien n'accède qu'aux interventions qui lui sont affectées ; pour les autres, elles n'existent pas. */
async function assertAccess(executor: Executor, actor: Actor, interventionId: string) {
  if (isManager(actor)) return;
  const [row] = await executor.select({ n: count() }).from(interventionAssignments)
    .where(and(eq(interventionAssignments.interventionId, interventionId), eq(interventionAssignments.mechanicUserId, actor.userId ?? '')));
  if (!row?.n) throw new AppError('NOT_FOUND', 'Intervention introuvable.');
}

async function lockIntervention(tx: Transaction, actor: Actor, id: string) {
  requireWorkshop(actor);
  const [row] = await tx.select().from(interventions).where(eq(interventions.id, id)).for('update');
  if (!row) throw new AppError('NOT_FOUND', 'Intervention introuvable.');
  await assertAccess(tx, actor, id);
  return row;
}

function assertOpen(i: Intervention) {
  if (!OPEN_PHASES.includes(i.phase)) throw new AppError('PRECONDITION_FAILED', `Intervention « ${PHASES[i.phase].toLowerCase()} » : plus de modification possible.`);
}

async function vehicleLabel(i: Pick<Intervention, 'customerId' | 'customerVehicleId' | 'vehicleText'>) {
  if (!i.customerVehicleId) return i.vehicleText;
  const vehicle = (await listCustomerVehicles(i.customerId)).find((v) => v.id === i.customerVehicleId);
  return vehicle ? [vehicle.nickname, vehicle.label, vehicle.registrationPlate].filter(Boolean).join(' · ') : i.vehicleText;
}

async function notifyPhase(tx: Transaction, i: Intervention, phase: Phase) {
  const vehicle = (await vehicleLabel(i)) ?? 'véhicule';
  const base = { name: i.contactName, number: i.number, vehicle, url: interventionUrl(i) };
  await notify(tx, {
    event: phase === 'ready' ? 'intervention.ready' : 'intervention.status',
    to: { email: i.contactEmail, phone: i.contactPhone, customerId: i.customerId }, dedupeKey: `intervention:${i.id}:${phase}:${Date.now()}`,
    data: phase === 'ready' ? base : { ...base, status: CUSTOMER_PHASES[phase].toLowerCase() },
  });
}

/** Tâches créées à partir des lignes de main-d'œuvre d'un devis accepté. */
async function tasksFromQuote(tx: Transaction, interventionId: string, lines: { lineType: string; description: string; serviceId: string | null }[]) {
  const labor = lines.filter((l) => l.lineType === 'labor');
  const [last] = await tx.select({ n: count() }).from(interventionTasks).where(eq(interventionTasks.interventionId, interventionId));
  if (labor.length) {
    await tx.insert(interventionTasks).values(labor.map((l, i) => ({ interventionId, description: l.description, serviceId: l.serviceId, position: (last?.n ?? 0) + i })));
  }
}

/* ---------- Ouverture ---------- */

export interface OpenInterventionInput {
  customerId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  customerVehicleId: string | null;
  vehicleText: string | null;
  appointmentId: string | null;
  /** Devis accepté à transformer en travaux. */
  quoteId: string | null;
  reportedProblem: string | null;
  mileageIn: number | null;
  estimatedCompletionAt: Date | null;
}

/** Réception d'un véhicule : directe, depuis un rendez-vous ou depuis un devis accepté. */
export async function openIntervention(actor: Actor, input: OpenInterventionInput): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'interventions.manage');
  try {
    return await getDb().transaction(async (tx) => {
      const converted = input.quoteId ? await convertAcceptedQuote(tx, input.quoteId, actor.userId) : null;
      const q = converted?.quote;
      const customerId = input.customerId ?? q?.customerId ?? null;
      const identity = customerId ? await getBillingIdentity(tx, customerId) : null;
      if (customerId && !identity) throw new AppError('VALIDATION_FAILED', 'Client introuvable.');
      const contactName = input.contactName ?? q?.contactName ?? identity?.companyName ?? identity?.name ?? null;
      const contactPhone = input.contactPhone ?? q?.contactPhone ?? identity?.phone ?? null;
      const contactEmail = input.contactEmail ?? q?.contactEmail ?? identity?.email ?? null;
      if (!contactName) throw new AppError('VALIDATION_FAILED', 'Indiquez le nom du client.', { fieldErrors: { contactName: 'Nom obligatoire' } });
      if (!customerId && !contactPhone) throw new AppError('VALIDATION_FAILED', 'Indiquez le téléphone du client.', { fieldErrors: { contactPhone: 'Téléphone obligatoire' } });
      const vehicleId = input.customerVehicleId ?? q?.customerVehicleId ?? null;
      if (vehicleId) {
        const [vehicle] = await tx.select({ id: customerVehicles.id }).from(customerVehicles)
          .where(and(eq(customerVehicles.id, vehicleId), eq(customerVehicles.customerId, customerId ?? '')));
        if (!vehicle) throw new AppError('VALIDATION_FAILED', 'Véhicule introuvable pour ce client.');
      }
      const reportedProblem = input.reportedProblem ?? (q ? `Travaux du devis ${q.number}` : null);
      if (!reportedProblem) throw new AppError('VALIDATION_FAILED', 'Décrivez le problème signalé.', { fieldErrors: { reportedProblem: 'Champ obligatoire' } });

      const owner = customerId ?? await createWebCustomer(tx, { name: contactName, phone: contactPhone!, email: contactEmail });
      const number = await nextNumber(tx, 'INT');
      const [row] = await tx.insert(interventions).values({
        number, customerId: owner, customerVehicleId: vehicleId, vehicleText: input.vehicleText ?? q?.vehicleText ?? null, contactName, contactPhone, contactEmail,
        appointmentId: input.appointmentId, quoteId: q?.id ?? null, acceptedRevisionId: converted?.revisionId ?? null, reportedProblem,
        mileageIn: input.mileageIn, estimatedCompletionAt: input.estimatedCompletionAt, createdBy: actor.userId,
      }).returning();
      if (converted) await tasksFromQuote(tx, row!.id, converted.lines);
      await tx.insert(interventionPhaseHistory).values({ interventionId: row!.id, fromPhase: null, toPhase: 'intake', changedBy: actor.userId });
      await recordAudit(tx, {
        actor: toAuditActor(actor), action: 'intervention.opened', entityType: 'intervention', entityId: row!.id,
        after: { number, appointmentId: input.appointmentId, quoteId: q?.id ?? null },
      });
      await notifyPhase(tx, row!, 'intake');
      return { id: row!.id, number };
    });
  } catch (error) {
    if (pgErrorCode(error) === '23505') throw new AppError('CONFLICT', 'Une intervention existe déjà pour ce rendez-vous ou ce devis.');
    throw error;
  }
}

/** Rattache un devis en préparation : l'intervention attend alors l'accord du client. */
export async function linkQuote(actor: Actor, id: string, quoteId: string): Promise<void> {
  requirePermission(actor, 'interventions.manage');
  await getDb().transaction(async (tx) => {
    const i = await lockIntervention(tx, actor, id);
    assertOpen(i);
    if (i.quoteId) throw new AppError('CONFLICT', 'Un devis est déjà rattaché à cette intervention.');
    const status = await quoteStatus(tx, quoteId);
    if (!status || !['draft', 'sent', 'accepted'].includes(status)) throw new AppError('PRECONDITION_FAILED', 'Ce devis ne peut pas être rattaché.');
    await tx.update(interventions).set({ quoteId }).where(eq(interventions.id, id));
    if (i.phase === 'intake' || i.phase === 'diagnosis') {
      await tx.update(interventions).set({ phase: 'awaiting_approval' }).where(eq(interventions.id, id));
      await tx.insert(interventionPhaseHistory).values({ interventionId: id, fromPhase: i.phase, toPhase: 'awaiting_approval', changedBy: actor.userId, note: 'Devis établi' });
    }
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'intervention.quote_linked', entityType: 'intervention', entityId: id, after: { quoteId } });
  });
}

/* ---------- Avancement ---------- */

/**
 * Change de phase. Le mécanicien avance son propre travail ; le responsable décide du reste.
 * `note` sert de motif (annulation, dérogation à l'accord du devis ou à la facture avant restitution).
 */
export async function changePhase(actor: Actor, id: string, to: Phase, note: string | null): Promise<void> {
  await getDb().transaction(async (tx) => {
    const i = await lockIntervention(tx, actor, id);
    const manager = isManager(actor);
    if (!canMove(i.phase, to)) throw new AppError('PRECONDITION_FAILED', `Passage impossible de « ${PHASES[i.phase]} » à « ${PHASES[to]} ».`);
    if (!manager && !mechanicCanMove(i.phase, to)) throw new AppError('FORBIDDEN', 'Cette étape est décidée par le responsable de l’atelier.');
    if (to === 'cancelled' && !note) throw new AppError('VALIDATION_FAILED', 'Indiquez le motif de l’annulation.', { fieldErrors: { note: 'Motif obligatoire' } });

    const quote = i.quoteId ? await quoteStatus(tx, i.quoteId) : null;
    const gate = approvalGate(i.phase, to, quote, manager ? note : null);
    if (gate) throw new AppError('PRECONDITION_FAILED', gate, { fieldErrors: { note: 'Motif de la dérogation' } });
    const changes: Partial<typeof interventions.$inferInsert> = { phase: to };
    if (i.phase === 'awaiting_approval' && quote === 'accepted' && i.quoteId) {
      const converted = await convertAcceptedQuote(tx, i.quoteId, actor.userId);
      changes.acceptedRevisionId = converted.revisionId;
      await tasksFromQuote(tx, id, converted.lines);
    }
    if (to === 'done' && !i.completedAt) changes.completedAt = new Date();
    if (to === 'released') {
      const invoice = await interventionInvoice(tx, id);
      if (!invoice && !note) {
        throw new AppError('PRECONDITION_FAILED', 'Aucune facture émise : indiquez le motif pour restituer sans facture.', { fieldErrors: { note: 'Motif de la dérogation' } });
      }
      changes.releasedAt = new Date();
      if (!invoice) changes.releaseOverride = note;
    }
    const [row] = await tx.update(interventions).set(changes).where(eq(interventions.id, id)).returning();
    if (to === 'done' || to === 'cancelled' || to === 'awaiting_parts') {
      // Travail interrompu ou terminé : les chronomètres encore en marche s'arrêtent maintenant.
      // Heure de l'application (comme au démarrage), jamais antérieure au début : pas de décalage d'horloge avec la base.
      const end = sql`greatest(${new Date().toISOString()}::timestamptz, ${interventionTimeEntries.startedAt})`;
      await tx.update(interventionTimeEntries).set({
        endedAt: end, durationMinutes: sql`greatest(1, ceil(extract(epoch from ${end} - ${interventionTimeEntries.startedAt}) / 60))::int`,
      }).where(and(eq(interventionTimeEntries.interventionId, id), isNull(interventionTimeEntries.endedAt)));
    }
    await tx.insert(interventionPhaseHistory).values({ interventionId: id, fromPhase: i.phase, toPhase: to, changedBy: actor.userId, note });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: `intervention.${to}`, entityType: 'intervention', entityId: id,
      before: { phase: i.phase }, after: { phase: to }, reason: note ?? undefined,
    });
    if (NOTIFIED_PHASES.includes(to)) await notifyPhase(tx, row!, to);
  });
}

export interface DetailsInput {
  diagnosis: string | null;
  workToDo: string | null;
  observations: string | null;
  mileageIn: number | null;
  estimatedCompletionAt: Date | null;
  internalNotes: string | null;
}

/** Fiche technique. Le mécanicien renseigne diagnostic et observations ; le délai et les notes internes restent au responsable. */
export async function saveInterventionDetails(actor: Actor, id: string, input: DetailsInput): Promise<void> {
  await getDb().transaction(async (tx) => {
    const i = await lockIntervention(tx, actor, id);
    assertOpen(i);
    const manager = isManager(actor);
    await tx.update(interventions).set({
      diagnosis: input.diagnosis, workToDo: input.workToDo, observations: input.observations, mileageIn: input.mileageIn,
      ...(manager ? { estimatedCompletionAt: input.estimatedCompletionAt, internalNotes: input.internalNotes } : {}),
    }).where(eq(interventions.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'intervention.details_saved', entityType: 'intervention', entityId: id });
  });
}

/* ---------- Équipe ---------- */

export async function listMechanics(): Promise<{ id: string; name: string }[]> {
  const [assigned, managers] = await Promise.all([listStaffWithPermission('interventions.assigned'), listStaffWithPermission('interventions.manage')]);
  const all = new Map([...assigned, ...managers].map((u) => [u.id, u]));
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export async function assignMechanic(actor: Actor, id: string, userId: string, role: 'lead' | 'assistant'): Promise<void> {
  requirePermission(actor, 'interventions.manage');
  if (!(await listMechanics()).some((m) => m.id === userId)) throw new AppError('VALIDATION_FAILED', 'Ce membre du personnel n’a pas accès à l’atelier.');
  await getDb().transaction(async (tx) => {
    const i = await lockIntervention(tx, actor, id);
    assertOpen(i);
    if (role === 'lead') {
      await tx.update(interventionAssignments).set({ role: 'assistant' })
        .where(and(eq(interventionAssignments.interventionId, id), eq(interventionAssignments.role, 'lead')));
    }
    await tx.insert(interventionAssignments).values({ interventionId: id, mechanicUserId: userId, role, assignedBy: actor.userId })
      .onConflictDoUpdate({ target: [interventionAssignments.interventionId, interventionAssignments.mechanicUserId], set: { role } });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'intervention.assigned', entityType: 'intervention', entityId: id, after: { userId, role } });
  });
}

export async function unassignMechanic(actor: Actor, id: string, userId: string): Promise<void> {
  requirePermission(actor, 'interventions.manage');
  await getDb().transaction(async (tx) => {
    await lockIntervention(tx, actor, id);
    await tx.delete(interventionAssignments).where(and(eq(interventionAssignments.interventionId, id), eq(interventionAssignments.mechanicUserId, userId)));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'intervention.unassigned', entityType: 'intervention', entityId: id, after: { userId } });
  });
}

/* ---------- Tâches, temps, notes, photos ---------- */

export async function addTask(actor: Actor, id: string, description: string, serviceId: string | null = null): Promise<void> {
  await getDb().transaction(async (tx) => {
    const i = await lockIntervention(tx, actor, id);
    assertOpen(i);
    const [last] = await tx.select({ n: count() }).from(interventionTasks).where(eq(interventionTasks.interventionId, id));
    await tx.insert(interventionTasks).values({ interventionId: id, description, serviceId, position: last?.n ?? 0 });
  });
}

export async function setTaskStatus(actor: Actor, taskId: string, status: TaskStatus): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [task] = await tx.select().from(interventionTasks).where(eq(interventionTasks.id, taskId));
    if (!task) throw new AppError('NOT_FOUND', 'Tâche introuvable.');
    assertOpen(await lockIntervention(tx, actor, task.interventionId));
    const done = status === 'done';
    await tx.update(interventionTasks).set({ status, completedAt: done ? new Date() : null, completedBy: done ? actor.userId : null }).where(eq(interventionTasks.id, taskId));
  });
}

/** Démarre le chronomètre du mécanicien connecté ; un seul en cours à la fois (contrôlé en base). */
export async function startTimer(actor: Actor, id: string, now = new Date()): Promise<void> {
  if (!actor.userId) throw new AppError('FORBIDDEN', 'Réservé au personnel.');
  try {
    await getDb().transaction(async (tx) => {
      const i = await lockIntervention(tx, actor, id);
      assertOpen(i);
      if (i.phase === 'ready') throw new AppError('PRECONDITION_FAILED', 'Le véhicule est prêt : les travaux sont terminés.');
      await tx.insert(interventionTimeEntries).values({ interventionId: id, mechanicUserId: actor.userId!, startedAt: now });
    });
  } catch (error) {
    if (pgErrorCode(error) === '23505') throw new AppError('CONFLICT', 'Un chronomètre est déjà en cours : arrêtez-le d’abord.');
    throw error;
  }
}

export async function stopTimer(actor: Actor, id: string, note: string | null = null, now = new Date()): Promise<number> {
  return getDb().transaction(async (tx) => {
    await lockIntervention(tx, actor, id);
    const [running] = await tx.select().from(interventionTimeEntries).where(and(
      eq(interventionTimeEntries.interventionId, id), eq(interventionTimeEntries.mechanicUserId, actor.userId ?? ''), isNull(interventionTimeEntries.endedAt),
    )).for('update');
    if (!running) throw new AppError('PRECONDITION_FAILED', 'Aucun chronomètre en cours sur cette intervention.');
    const minutes = minutesBetween(running.startedAt, now);
    await tx.update(interventionTimeEntries).set({ endedAt: now, durationMinutes: minutes, note }).where(eq(interventionTimeEntries.id, running.id));
    return minutes;
  });
}

export async function addInterventionNote(actor: Actor, id: string, body: string, visibility: 'internal' | 'customer'): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockIntervention(tx, actor, id);
    await tx.insert(interventionNotes).values({ interventionId: id, authorId: actor.userId, body, visibility });
  });
}

export async function addInterventionPhotos(
  actor: Actor, id: string, files: unknown[], phase: 'before' | 'during' | 'after' | 'diagnosis', visibleToCustomer: boolean,
): Promise<number> {
  requireWorkshop(actor);
  await assertAccess(getDb(), actor, id);
  const stored = await storeImages(files, 'interventions', actor.userId, 10);
  if (!stored.length) throw new AppError('VALIDATION_FAILED', 'Choisissez au moins une photo.', { fieldErrors: { photos: 'Photo obligatoire' } });
  await getDb().transaction(async (tx) => {
    assertOpen(await lockIntervention(tx, actor, id));
    await tx.insert(interventionMedia).values(stored.map((m) => ({ interventionId: id, mediaId: m.id, phase, visibleToCustomer, uploadedBy: actor.userId })));
  });
  return stored.length;
}

/* ---------- Lecture ---------- */

export const INTERVENTION_VIEWS = { en_cours: 'Au garage', prets: 'Prêts', restitues: 'Restitués', toutes: 'Toutes' } as const;
export type InterventionView = keyof typeof INTERVENTION_VIEWS;

export async function listInterventions(actor: Actor, { view = 'en_cours', q, page = 1, pageSize = 30 }: { view?: InterventionView; q?: string; page?: number; pageSize?: number }) {
  requireWorkshop(actor);
  const term = q?.trim();
  const mine = isManager(actor) ? undefined
    : sql`exists (select 1 from intervention_assignments a where a.intervention_id = ${interventions.id} and a.mechanic_user_id = ${actor.userId})`;
  const where = and(
    mine,
    {
      en_cours: inArray(interventions.phase, OPEN_PHASES.filter((p) => p !== 'ready')), prets: eq(interventions.phase, 'ready'),
      restitues: eq(interventions.phase, 'released'), toutes: undefined,
    }[view],
    term ? or(ilike(interventions.number, contains(term)), ilike(interventions.contactName, contains(term)), ilike(interventions.vehicleText, contains(term))) : undefined,
  );
  const db = getDb();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: interventions.id, number: interventions.number, phase: interventions.phase, contactName: interventions.contactName, vehicleText: interventions.vehicleText,
      customerId: interventions.customerId, customerVehicleId: interventions.customerVehicleId, checkedInAt: interventions.checkedInAt,
      estimatedCompletionAt: interventions.estimatedCompletionAt, reportedProblem: interventions.reportedProblem,
      lead: sql<string | null>`(select u.name from intervention_assignments a join users u on u.id = a.mechanic_user_id where a.intervention_id = ${interventions.id} and a.role = 'lead')`,
    }).from(interventions).where(where).orderBy(view === 'en_cours' ? asc(interventions.checkedInAt) : desc(interventions.updatedAt))
      .limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(interventions).where(where),
  ]);
  return { rows, total: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize) };
}

/** Compteur du menu : véhicules au garage (tous pour le responsable, les siens pour le mécanicien). */
export async function countOpenInterventions(actor: Actor): Promise<number> {
  return (await listInterventions(actor, { view: 'en_cours', pageSize: 1 })).total;
}

export async function getIntervention(actor: Actor, id: string) {
  requireWorkshop(actor);
  const db = getDb();
  const [i] = await db.select().from(interventions).where(eq(interventions.id, id));
  if (!i) return null;
  try {
    await assertAccess(db, actor, id);
  } catch {
    return null;
  }
  const [team, tasks, time, notes, media, history, quote, invoice] = await Promise.all([
    db.select({ userId: interventionAssignments.mechanicUserId, role: interventionAssignments.role, name: users.name }).from(interventionAssignments)
      .innerJoin(users, eq(users.id, interventionAssignments.mechanicUserId)).where(eq(interventionAssignments.interventionId, id)).orderBy(asc(interventionAssignments.assignedAt)),
    db.select().from(interventionTasks).where(eq(interventionTasks.interventionId, id)).orderBy(asc(interventionTasks.position)),
    db.select({ entry: interventionTimeEntries, name: users.name }).from(interventionTimeEntries).innerJoin(users, eq(users.id, interventionTimeEntries.mechanicUserId))
      .where(eq(interventionTimeEntries.interventionId, id)).orderBy(desc(interventionTimeEntries.startedAt)),
    db.select({ note: interventionNotes, author: users.name }).from(interventionNotes).leftJoin(users, eq(users.id, interventionNotes.authorId))
      .where(eq(interventionNotes.interventionId, id)).orderBy(desc(interventionNotes.createdAt)),
    db.select().from(interventionMedia).where(eq(interventionMedia.interventionId, id)).orderBy(asc(interventionMedia.createdAt)),
    db.select({ h: interventionPhaseHistory, by: users.name }).from(interventionPhaseHistory).leftJoin(users, eq(users.id, interventionPhaseHistory.changedBy))
      .where(eq(interventionPhaseHistory.interventionId, id)).orderBy(asc(interventionPhaseHistory.createdAt)),
    i.quoteId ? db.select({ id: quotes.id, number: quotes.number, status: quotes.status }).from(quotes).where(eq(quotes.id, i.quoteId)).then((r) => r[0] ?? null) : null,
    interventionInvoice(db, id),
  ]);
  const urls = await getMedia(media.map((m) => m.mediaId));
  const minutes = time.reduce((s, t) => s + (t.entry.durationMinutes ?? 0), 0);
  return {
    ...i, vehicleLabel: await vehicleLabel(i), team, tasks, notes, history, quote, invoice, url: interventionUrl(i), totalMinutes: minutes,
    time: time.map((t) => ({ ...t.entry, name: t.name })),
    media: media.flatMap((m) => (urls.get(m.mediaId) ? [{ ...m, url: urls.get(m.mediaId)!.url }] : [])),
    runningTimer: time.find((t) => t.entry.mechanicUserId === actor.userId && !t.entry.endedAt)?.entry ?? null,
  };
}

const isOwner = (i: Intervention, access: InterventionAccess) =>
  (access.customerId !== null && i.customerId === access.customerId) || checkToken('intervention', i.id, access.token);

/** Suivi client : étape, tâches, notes et photos marquées visibles. Jamais les notes internes ni le temps passé. */
export async function getInterventionForCustomer(number: string, access: InterventionAccess) {
  const db = getDb();
  const [i] = await db.select().from(interventions).where(eq(interventions.number, number.toUpperCase()));
  if (!i || !isOwner(i, access)) return null;
  const [tasks, notes, media, history, quote] = await Promise.all([
    db.select({ id: interventionTasks.id, description: interventionTasks.description, status: interventionTasks.status }).from(interventionTasks)
      .where(and(eq(interventionTasks.interventionId, i.id), sql`${interventionTasks.status} <> 'cancelled'`)).orderBy(asc(interventionTasks.position)),
    db.select({ id: interventionNotes.id, body: interventionNotes.body, createdAt: interventionNotes.createdAt }).from(interventionNotes)
      .where(and(eq(interventionNotes.interventionId, i.id), eq(interventionNotes.visibility, 'customer'))).orderBy(desc(interventionNotes.createdAt)),
    db.select().from(interventionMedia).where(and(eq(interventionMedia.interventionId, i.id), eq(interventionMedia.visibleToCustomer, true))),
    db.select({ toPhase: interventionPhaseHistory.toPhase, createdAt: interventionPhaseHistory.createdAt }).from(interventionPhaseHistory)
      .where(eq(interventionPhaseHistory.interventionId, i.id)).orderBy(asc(interventionPhaseHistory.createdAt)),
    i.quoteId ? db.select({ number: quotes.number }).from(quotes).where(eq(quotes.id, i.quoteId)).then((r) => r[0] ?? null) : null,
  ]);
  const urls = await getMedia(media.map((m) => m.mediaId));
  return {
    id: i.id, number: i.number, phase: i.phase, status: CUSTOMER_PHASES[i.phase], contactName: i.contactName, vehicleLabel: await vehicleLabel(i),
    reportedProblem: i.reportedProblem, checkedInAt: i.checkedInAt, estimatedCompletionAt: i.estimatedCompletionAt, releasedAt: i.releasedAt,
    tasks, notes, history, quoteNumber: quote?.number ?? null, token: interventionToken(i.id),
    photos: media.flatMap((m) => (urls.get(m.mediaId) ? [{ id: m.id, url: urls.get(m.mediaId)!.url, caption: m.caption }] : [])),
  };
}

export async function listCustomerInterventions(customerId: string) {
  const rows = await getDb().select().from(interventions).where(eq(interventions.customerId, customerId)).orderBy(desc(interventions.checkedInAt)).limit(50);
  return Promise.all(rows.map(async (i) => ({
    id: i.id, number: i.number, phase: i.phase, status: CUSTOMER_PHASES[i.phase], checkedInAt: i.checkedInAt, vehicleLabel: await vehicleLabel(i),
  })));
}
