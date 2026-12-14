import 'server-only';
import { and, asc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { deleteOrDeactivate, removalMessage, type RemovalOutcome } from '@/platform/db/removal';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { getSetting } from '@/platform/settings';
import { addDays, checkOpeningHours, computeAvailability, localDay, type Booking, type DaySlots, type OpeningRange } from '../domain/availability';
import { HOLDING_STATUSES } from '../domain/appointments';
import type { ResourceType } from '../domain/services';
import { appointments, businessHours, garageClosures, garageResources, garageServices } from '../infra/schema';

const hm = (t: string) => t.slice(0, 5);

/** Grille horaire, triée par jour puis par heure d'ouverture (lecture publique : affichée sur le site). */
export async function getOpeningHours(): Promise<OpeningRange[]> {
  const rows = await getDb().select().from(businessHours).orderBy(asc(businessHours.weekday), asc(businessHours.opensAt));
  return rows.map((r) => ({ weekday: r.weekday, opensAt: hm(r.opensAt), closesAt: hm(r.closesAt) }));
}

/** Remplace toute la grille horaire. */
export async function saveOpeningHours(actor: Actor, hours: OpeningRange[]): Promise<void> {
  requirePermission(actor, 'garage.manage');
  const error = checkOpeningHours(hours);
  if (error) throw new AppError('VALIDATION_FAILED', error);
  await getDb().transaction(async (tx) => {
    const before = await tx.select().from(businessHours).orderBy(asc(businessHours.weekday), asc(businessHours.opensAt));
    await tx.delete(businessHours);
    if (hours.length) await tx.insert(businessHours).values(hours.map((h) => ({ weekday: h.weekday, opensAt: h.opensAt, closesAt: h.closesAt })));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'garage.hours_updated', entityType: 'business_hours', entityId: 'garage',
      before: before.map((r) => `${r.weekday} ${hm(r.opensAt)}-${hm(r.closesAt)}`), after: hours.map((r) => `${r.weekday} ${r.opensAt}-${r.closesAt}`),
    });
  });
}

/** Fermetures en cours ou à venir. */
export async function listClosures(from = new Date()) {
  return getDb().select().from(garageClosures).where(gt(garageClosures.endsAt, from)).orderBy(asc(garageClosures.startsAt));
}

export async function addClosure(actor: Actor, input: { startsAt: Date; endsAt: Date; reason: string }): Promise<string> {
  requirePermission(actor, 'garage.manage');
  if (input.endsAt <= input.startsAt) throw new AppError('VALIDATION_FAILED', 'La fin doit suivre le début.', { fieldErrors: { endsAt: 'La fin doit suivre le début' } });
  return getDb().transaction(async (tx) => {
    const [row] = await tx.insert(garageClosures).values({ ...input, createdBy: actor.userId }).returning({ id: garageClosures.id });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'garage.closure_added', entityType: 'garage_closure', entityId: row!.id, after: input });
    return row!.id;
  });
}

export async function deleteClosure(actor: Actor, id: string): Promise<void> {
  requirePermission(actor, 'garage.manage');
  await getDb().transaction(async (tx) => {
    const [row] = await tx.delete(garageClosures).where(eq(garageClosures.id, id)).returning();
    if (!row) throw new AppError('NOT_FOUND', 'Fermeture introuvable.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'garage.closure_deleted', entityType: 'garage_closure', entityId: id, before: { startsAt: row.startsAt, endsAt: row.endsAt, reason: row.reason } });
  });
}

export async function listResources(actor: Actor) {
  requirePermission(actor, 'garage.read');
  return getDb().select().from(garageResources).orderBy(asc(garageResources.position), asc(garageResources.name));
}

export async function saveResource(actor: Actor, input: { id: string | null; name: string; type: ResourceType; isActive: boolean; position: number }): Promise<string> {
  requirePermission(actor, 'garage.manage');
  return getDb().transaction(async (tx) => {
    const values = { name: input.name, type: input.type, isActive: input.isActive, position: input.position };
    const [row] = input.id
      ? await tx.update(garageResources).set(values).where(eq(garageResources.id, input.id)).returning({ id: garageResources.id })
      : await tx.insert(garageResources).values(values).returning({ id: garageResources.id });
    if (!row) throw new AppError('NOT_FOUND', 'Poste introuvable.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: input.id ? 'garage.resource_updated' : 'garage.resource_created', entityType: 'garage_resource', entityId: row.id, after: values });
    return row.id;
  });
}

/** Réglages de la prise de rendez-vous ; `missing` liste ceux qui restent à renseigner. */
export async function getBookingRules() {
  const enabled = await getSetting('garage.booking_enabled');
  const stepMinutes = await getSetting('garage.slot_minutes');
  const minNoticeHours = await getSetting('garage.min_notice_hours');
  const maxDaysAhead = await getSetting('garage.max_days_ahead');
  const missing = [stepMinutes === null && 'pas des créneaux', minNoticeHours === null && 'délai minimum', maxDaysAhead === null && 'horizon de réservation'].filter((m): m is string => !!m);
  return { enabled: enabled === true, stepMinutes, minNoticeHours, maxDaysAhead, missing };
}

/**
 * Occupation des postes sur une période. Un rendez-vous confirmé occupe son poste ; une demande
 * ou une proposition en attente réserve un poste quelconque (sans poste attribué).
 */
async function loadBookings(executor: Executor, from: Date, to: Date): Promise<Booking[]> {
  const rows = await executor.select({
    status: appointments.status, startsAt: appointments.startsAt, endsAt: appointments.endsAt,
    proposedStartsAt: appointments.proposedStartsAt, proposedEndsAt: appointments.proposedEndsAt, resourceId: appointments.resourceId,
  }).from(appointments).where(and(inArray(appointments.status, [...HOLDING_STATUSES]), or(
    and(lt(appointments.startsAt, to), sql`${appointments.endsAt} > ${from}`),
    and(lt(appointments.proposedStartsAt, to), sql`${appointments.proposedEndsAt} > ${from}`),
  )));
  return rows.map((r) => (r.status === 'proposed' && r.proposedStartsAt && r.proposedEndsAt
    ? { start: r.proposedStartsAt, end: r.proposedEndsAt, resourceId: null }
    : { start: r.startsAt, end: r.endsAt, resourceId: r.status === 'confirmed' || r.status === 'checked_in' ? r.resourceId : null }));
}

export type AvailabilityResult =
  | { status: 'ok'; days: DaySlots[]; durationMinutes: number }
  | { status: 'unavailable'; reason: string };

/**
 * Créneaux libres pour un ensemble de prestations réservées ensemble.
 * Durée = somme des durées ; postes = ceux du type exigé (un seul type par rendez-vous), sinon tous les postes actifs.
 */
export async function getAvailability(input: { serviceIds: string[]; firstDay?: string; days?: number; now?: Date; executor?: Executor }): Promise<AvailabilityResult> {
  const rules = await getBookingRules();
  if (!rules.enabled) return { status: 'unavailable', reason: 'La prise de rendez-vous en ligne est fermée pour le moment.' };
  if (rules.missing.length) return { status: 'unavailable', reason: 'La prise de rendez-vous en ligne n’est pas encore configurée.' };
  if (!input.serviceIds.length) return { status: 'unavailable', reason: 'Choisissez au moins une prestation.' };

  const db = input.executor ?? getDb();
  const services = await db.select().from(garageServices).where(inArray(garageServices.id, input.serviceIds));
  if (services.length !== new Set(input.serviceIds).size || services.some((s) => !s.isActive || !s.bookableOnline || !s.durationMinutes)) {
    return { status: 'unavailable', reason: 'Une prestation choisie ne se réserve pas en ligne : demandez un devis.' };
  }
  const types = new Set(services.map((s) => s.requiredResourceType).filter((t): t is ResourceType => t !== null));
  if (types.size > 1) return { status: 'unavailable', reason: 'Ces prestations demandent des postes différents : réservez-les séparément.' };
  const [type] = [...types];
  const resources = (await db.select().from(garageResources).where(eq(garageResources.isActive, true))).filter((r) => !type || r.type === type);
  if (!resources.length) return { status: 'unavailable', reason: 'Aucun poste disponible pour cette prestation.' };

  const now = input.now ?? new Date();
  const today = localDay(now);
  const lastAllowed = addDays(today, rules.maxDaysAhead!);
  const firstDay = input.firstDay && input.firstDay > today ? input.firstDay : today;
  const lastDay = addDays(firstDay, (input.days ?? 7) - 1) < lastAllowed ? addDays(firstDay, (input.days ?? 7) - 1) : lastAllowed;
  if (firstDay > lastAllowed) return { status: 'ok', days: [], durationMinutes: 0 };

  const durationMinutes = services.reduce((sum, s) => sum + s.durationMinutes!, 0);
  const windowStart = new Date(`${firstDay}T00:00:00+01:00`);
  const windowEnd = new Date(`${addDays(lastDay, 1)}T00:00:00+01:00`);
  const hours = await getOpeningHours();
  const closures = (await listClosures(windowStart)).map((c) => ({ start: c.startsAt, end: c.endsAt }));
  const bookings = await loadBookings(db, windowStart, windowEnd);

  const days = computeAvailability({
    hours, closures, bookings, resourceIds: resources.map((r) => r.id), durationMinutes, stepMinutes: rules.stepMinutes!,
    earliest: new Date(now.getTime() + rules.minNoticeHours! * 3600_000), firstDay, lastDay,
  });
  return { status: 'ok', days, durationMinutes };
}

/** Supprime un poste de travail jamais planifié ; sinon le désactive (plus proposé au planning). */
export async function deleteResource(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'garage.manage');
  return getDb().transaction(async (tx) => {
    const [resource] = await tx.select().from(garageResources).where(eq(garageResources.id, id)).for('update');
    if (!resource) throw new AppError('NOT_FOUND', 'Poste introuvable.');
    const outcome = await deleteOrDeactivate(tx, garageResources, id);
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'garage.resource_deleted' : 'garage.resource_deactivated', entityType: 'garage_resource', entityId: id, before: { name: resource.name } });
    return { outcome, message: removalMessage(outcome, `Poste « ${resource.name} »`, 'des rendez-vous y sont rattachés ; il n’est plus utilisé pour les nouveaux') };
  });
}
