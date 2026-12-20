import 'server-only';
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { createWebCustomer, listCustomerVehicles } from '@/modules/customers';
import { customerVehicles } from '@/modules/customers/infra/schema';
import { notify } from '@/modules/notifications';
import { raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Transaction } from '@/platform/db/client';
import { pgErrorCode } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { can, requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { checkToken, deriveToken } from '@/platform/security/derive';
import { nextNumber } from '@/platform/sequences';
import { getSetting } from '@/platform/settings';
import {
  APPOINTMENT_STATUSES, canTransition, customerCanCancel, type AppointmentSource, type AppointmentStatus,
} from '../domain/appointments';
import { localDay } from '../domain/availability';
import type { ResourceType } from '../domain/services';
import { appointments, appointmentServices, appointmentStatusHistory, garageResources, garageServices } from '../infra/schema';
import { getAvailability } from './planning';

type Appointment = typeof appointments.$inferSelect;
type Access = { customerId: string | null; token: string | null };

export const appointmentToken = (id: string) => deriveToken('appointment', id);
export const appointmentUrl = (a: { number: string; id: string }) => `${getEnv().APP_URL}/rendez-vous/${a.number}?t=${appointmentToken(a.id)}`;

const dateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Libreville' });
/** « lundi 14 décembre à 08:00 ». */
export const appointmentDate = (d: Date) => dateFmt.format(d);

/** Sérialise les réservations : deux clients ne peuvent pas prendre le dernier poste libre en même temps. */
const lockPlanning = (tx: Transaction) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('garage.planning'))`);

async function history(tx: Transaction, appointmentId: string, from: AppointmentStatus | null, to: AppointmentStatus, by: string | null, note: string | null = null) {
  await tx.insert(appointmentStatusHistory).values({ appointmentId, fromStatus: from, toStatus: to, changedBy: by, note });
}

async function notifyCustomer(tx: Transaction, a: Appointment, event: 'appointment.requested' | 'appointment.confirmed' | 'appointment.changed', extra: Record<string, string> = {}) {
  await notify(tx, {
    event, to: { email: a.contactEmail, phone: a.contactPhone, customerId: a.customerId },
    dedupeKey: `appointment:${a.id}:${event}:${a.status}:${a.startsAt.getTime()}:${a.proposedStartsAt?.getTime() ?? ''}`,
    data: { name: a.contactName, number: a.number, date: appointmentDate(a.startsAt), url: appointmentUrl(a), ...extra },
  });
}

const requiredType = (services: { requiredResourceType: ResourceType | null }[]) => services.find((s) => s.requiredResourceType)?.requiredResourceType ?? null;

async function serviceTypeOf(tx: Transaction, appointmentId: string) {
  const rows = await tx.select({ requiredResourceType: garageServices.requiredResourceType }).from(appointmentServices)
    .innerJoin(garageServices, eq(garageServices.id, appointmentServices.serviceId)).where(eq(appointmentServices.appointmentId, appointmentId));
  return requiredType(rows);
}

/** Premier poste compatible libre sur le créneau (ordre du planning), sinon `null`. */
async function freeResource(tx: Transaction, type: ResourceType | null, startsAt: Date, endsAt: Date, exceptId: string): Promise<string | null> {
  const candidates = (await tx.select().from(garageResources).where(eq(garageResources.isActive, true)).orderBy(asc(garageResources.position)))
    .filter((r) => !type || r.type === type);
  for (const r of candidates) {
    const [busy] = await tx.select({ n: count() }).from(appointments).where(and(
      eq(appointments.resourceId, r.id), inArray(appointments.status, ['confirmed', 'checked_in']),
      lt(appointments.startsAt, endsAt), sql`${appointments.endsAt} > ${startsAt}`, sql`${appointments.id} <> ${exceptId}`,
    ));
    if (!busy?.n) return r.id;
  }
  return null;
}

async function lockAppointment(tx: Transaction, id: string) {
  const [row] = await tx.select().from(appointments).where(eq(appointments.id, id)).for('update');
  if (!row) throw new AppError('NOT_FOUND', 'Rendez-vous introuvable.');
  return row;
}

function assertTransition(a: Appointment, to: AppointmentStatus) {
  if (!canTransition(a.status, to)) throw new AppError('PRECONDITION_FAILED', `Impossible : le rendez-vous est « ${APPOINTMENT_STATUSES[a.status]} ».`);
}

/** Confirme sur un poste ; la contrainte d'exclusion de la base garantit l'absence de double réservation. */
async function confirmOn(tx: Transaction, a: Appointment, startsAt: Date, endsAt: Date, resourceId: string | null, by: string | null) {
  const resource = resourceId ?? await freeResource(tx, await serviceTypeOf(tx, a.id), startsAt, endsAt, a.id);
  if (!resource) throw new AppError('CONFLICT', 'Aucun poste compatible n’est libre sur ce créneau.');
  try {
    const [row] = await tx.update(appointments)
      .set({ status: 'confirmed', startsAt, endsAt, resourceId: resource, proposedStartsAt: null, proposedEndsAt: null, reminderSentAt: null })
      .where(eq(appointments.id, a.id)).returning();
    await history(tx, a.id, a.status, 'confirmed', by);
    await notifyCustomer(tx, row!, 'appointment.confirmed');
    return row!;
  } catch (error) {
    if (pgErrorCode(error) === '23P01') throw new AppError('CONFLICT', 'Ce poste est déjà occupé sur ce créneau.');
    throw error;
  }
}

export interface BookingInput {
  serviceIds: string[];
  startsAt: Date;
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  customerVehicleId: string | null;
  vehicleText: string | null;
  problemDescription: string | null;
}

/** Réservation en ligne : le créneau doit figurer parmi les créneaux libres au moment de l'enregistrement. */
export async function bookAppointment(owner: { customerId: string | null; userId: string | null }, input: BookingInput): Promise<{ id: string; number: string; token: string }> {
  return getDb().transaction(async (tx) => {
    await lockPlanning(tx);
    const availability = await getAvailability({ serviceIds: input.serviceIds, firstDay: localDay(input.startsAt), days: 1, executor: tx });
    if (availability.status !== 'ok') throw new AppError('PRECONDITION_FAILED', availability.reason);
    if (!availability.days[0]?.slots.some((s) => s.getTime() === input.startsAt.getTime())) {
      throw new AppError('CONFLICT', 'Ce créneau n’est plus disponible. Choisissez-en un autre.');
    }
    if (input.customerVehicleId) {
      const [vehicle] = await tx.select({ id: customerVehicles.id }).from(customerVehicles)
        .where(and(eq(customerVehicles.id, input.customerVehicleId), eq(customerVehicles.customerId, owner.customerId ?? ''), isNull(customerVehicles.archivedAt)));
      if (!vehicle) throw new AppError('VALIDATION_FAILED', 'Véhicule introuvable.');
    }
    const customerId = owner.customerId ?? await createWebCustomer(tx, { name: input.contactName, phone: input.contactPhone, email: input.contactEmail });
    const number = await nextNumber(tx, 'RDV');
    const endsAt = new Date(input.startsAt.getTime() + availability.durationMinutes * 60_000);
    const [row] = await tx.insert(appointments).values({
      number, customerId, customerVehicleId: input.customerVehicleId, vehicleText: input.vehicleText, contactName: input.contactName, contactPhone: input.contactPhone,
      contactEmail: input.contactEmail, status: 'requested', startsAt: input.startsAt, endsAt, problemDescription: input.problemDescription, source: 'web', createdBy: owner.userId,
    }).returning();
    await tx.insert(appointmentServices).values([...new Set(input.serviceIds)].map((serviceId) => ({ appointmentId: row!.id, serviceId })));
    await history(tx, row!.id, null, 'requested', owner.userId);
    await recordAudit(tx, {
      actor: owner.userId ? { type: 'user', userId: owner.userId } : { type: 'system' }, action: 'appointment.requested', entityType: 'appointment', entityId: row!.id,
      after: { number, startsAt: input.startsAt.toISOString(), services: input.serviceIds },
    });
    await notifyCustomer(tx, row!, 'appointment.requested');
    await raiseAlert(tx, {
      kind: 'appointment', permission: 'garage.manage', url: `/admin/rendez-vous/${row!.id}`,
      title: `Rendez-vous demandé ${number}`, body: `${input.contactName} · ${appointmentDate(input.startsAt)}`,
    });
    const team = await getSetting('contact.email', tx);
    if (team) {
      await notify(tx, {
        event: 'appointment.staff_alert', to: { email: team }, channels: ['email'], dedupeKey: `appointment:${row!.id}:staff`,
        data: { number, name: input.contactName, date: appointmentDate(input.startsAt), url: `${getEnv().APP_URL}/admin/rendez-vous/${row!.id}` },
      });
    }
    return { id: row!.id, number, token: appointmentToken(row!.id) };
  });
}

export interface StaffAppointmentInput {
  customerId: string | null;
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  vehicleText: string | null;
  serviceIds: string[];
  startsAt: Date;
  resourceId: string | null;
  problemDescription: string | null;
  internalNotes: string | null;
  source: Exclude<AppointmentSource, 'web'>;
}

/** Rendez-vous pris par téléphone ou au comptoir : confirmé d'emblée, l'horaire est choisi par le garage. */
export async function createStaffAppointment(actor: Actor, input: StaffAppointmentInput): Promise<string> {
  requirePermission(actor, 'garage.manage');
  return getDb().transaction(async (tx) => {
    await lockPlanning(tx);
    const services = await tx.select().from(garageServices).where(inArray(garageServices.id, input.serviceIds));
    if (!services.length || services.length !== new Set(input.serviceIds).size) {
      throw new AppError('VALIDATION_FAILED', 'Choisissez au moins une prestation.', { fieldErrors: { serviceIds: 'Au moins une prestation' } });
    }
    // Sans durée renseignée, le garage bloque une heure par défaut sur le planning.
    const duration = services.reduce((sum, s) => sum + (s.durationMinutes ?? 0), 0) || 60;
    const customerId = input.customerId ?? await createWebCustomer(tx, { name: input.contactName, phone: input.contactPhone, email: input.contactEmail });
    const endsAt = new Date(input.startsAt.getTime() + duration * 60_000);
    const [row] = await tx.insert(appointments).values({
      number: await nextNumber(tx, 'RDV'), customerId, vehicleText: input.vehicleText, contactName: input.contactName,
      contactPhone: input.contactPhone, contactEmail: input.contactEmail, status: 'requested', startsAt: input.startsAt, endsAt,
      problemDescription: input.problemDescription, internalNotes: input.internalNotes, source: input.source, createdBy: actor.userId,
    }).returning();
    await tx.insert(appointmentServices).values(services.map((s) => ({ appointmentId: row!.id, serviceId: s.id })));
    await history(tx, row!.id, null, 'requested', actor.userId, input.source === 'phone' ? 'Pris par téléphone' : 'Pris au comptoir');
    await confirmOn(tx, row!, input.startsAt, endsAt, input.resourceId, actor.userId);
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'appointment.created', entityType: 'appointment', entityId: row!.id,
      after: { number: row!.number, startsAt: input.startsAt.toISOString(), source: input.source },
    });
    return row!.id;
  });
}

/** Confirme une demande, sur le poste choisi ou sur le premier poste compatible libre. */
export async function confirmAppointment(actor: Actor, id: string, resourceId: string | null): Promise<void> {
  requirePermission(actor, 'garage.manage');
  await getDb().transaction(async (tx) => {
    const a = await lockAppointment(tx, id);
    if (a.status !== 'requested') throw new AppError('PRECONDITION_FAILED', `Impossible : le rendez-vous est « ${APPOINTMENT_STATUSES[a.status]} ».`);
    await confirmOn(tx, a, a.startsAt, a.endsAt, resourceId, actor.userId);
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'appointment.confirmed', entityType: 'appointment', entityId: id, after: { resourceId } });
  });
}

/** Propose un autre horaire ; le client accepte ou refuse depuis son lien. */
export async function proposeAppointment(actor: Actor, id: string, startsAt: Date, note: string | null): Promise<void> {
  requirePermission(actor, 'garage.manage');
  await getDb().transaction(async (tx) => {
    const a = await lockAppointment(tx, id);
    assertTransition(a, 'proposed');
    const proposedEndsAt = new Date(startsAt.getTime() + (a.endsAt.getTime() - a.startsAt.getTime()));
    const [row] = await tx.update(appointments).set({ status: 'proposed', proposedStartsAt: startsAt, proposedEndsAt, resourceId: null })
      .where(eq(appointments.id, id)).returning();
    await history(tx, id, a.status, 'proposed', actor.userId, note);
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'appointment.proposed', entityType: 'appointment', entityId: id,
      before: { startsAt: a.startsAt }, after: { proposedStartsAt: startsAt },
    });
    await notifyCustomer(tx, row!, 'appointment.changed', {
      detail: `Le garage vous propose un autre horaire : ${appointmentDate(startsAt)}.${note ? ` ${note}` : ''} Acceptez ou refusez en ligne.`,
    });
  });
}

/** Refus, annulation, arrivée du véhicule, fin ou absence. */
export async function changeAppointmentStatus(
  actor: Actor, id: string, to: 'refused' | 'cancelled' | 'checked_in' | 'completed' | 'no_show', reason: string | null,
): Promise<void> {
  requirePermission(actor, 'garage.manage');
  const closing = to === 'refused' || to === 'cancelled';
  if (closing && !reason) throw new AppError('VALIDATION_FAILED', 'Indiquez le motif.', { fieldErrors: { reason: 'Motif obligatoire' } });
  await getDb().transaction(async (tx) => {
    const a = await lockAppointment(tx, id);
    assertTransition(a, to);
    const [row] = await tx.update(appointments)
      .set({ status: to, ...(closing ? { cancellationReason: reason, proposedStartsAt: null, proposedEndsAt: null } : {}) })
      .where(eq(appointments.id, id)).returning();
    await history(tx, id, a.status, to, actor.userId, reason);
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: `appointment.${to}`, entityType: 'appointment', entityId: id,
      before: { status: a.status }, after: { status: to }, reason: reason ?? undefined,
    });
    if (closing) {
      await notifyCustomer(tx, row!, 'appointment.changed', {
        detail: `${to === 'refused' ? 'Le garage ne peut pas honorer votre demande' : 'Votre rendez-vous est annulé'} (${appointmentDate(a.startsAt)}). Motif : ${reason}`,
      });
    }
  });
}

export async function saveAppointmentNotes(actor: Actor, id: string, internalNotes: string | null): Promise<void> {
  requirePermission(actor, 'garage.manage');
  const [row] = await getDb().update(appointments).set({ internalNotes }).where(eq(appointments.id, id)).returning({ id: appointments.id });
  if (!row) throw new AppError('NOT_FOUND', 'Rendez-vous introuvable.');
}

// ——— Lecture ———

export const APPOINTMENT_VIEWS = { a_traiter: 'À traiter', jour: 'Aujourd’hui', a_venir: 'À venir', tous: 'Tous' } as const;
export type AppointmentView = keyof typeof APPOINTMENT_VIEWS;

async function servicesByAppointment(ids: string[]) {
  const map = new Map<string, string[]>();
  if (!ids.length) return map;
  const rows = await getDb().select({ appointmentId: appointmentServices.appointmentId, name: garageServices.name }).from(appointmentServices)
    .innerJoin(garageServices, eq(garageServices.id, appointmentServices.serviceId))
    .where(inArray(appointmentServices.appointmentId, ids)).orderBy(asc(garageServices.position));
  for (const r of rows) map.set(r.appointmentId, [...(map.get(r.appointmentId) ?? []), r.name]);
  return map;
}

/** Un mécanicien ne voit que les rendez-vous à l'origine de ses interventions ; les autres n'existent pas pour lui. */
export const seesOnlyOwnAppointments = (actor: Actor) => can(actor, 'interventions.assigned') && !can(actor, 'garage.manage', 'interventions.manage');
const visibleTo = (actor: Actor) => (seesOnlyOwnAppointments(actor)
  ? sql`exists (select 1 from interventions i join intervention_assignments m on m.intervention_id = i.id where i.appointment_id = "appointments"."id" and m.mechanic_user_id = ${actor.userId})`
  : undefined);

export async function listAppointments(actor: Actor, view: AppointmentView, now = new Date()) {
  requirePermission(actor, 'garage.read');
  const dayStart = new Date(`${localDay(now)}T00:00:00+01:00`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const where = {
    a_traiter: inArray(appointments.status, ['requested', 'proposed']),
    jour: and(gte(appointments.startsAt, dayStart), lt(appointments.startsAt, dayEnd), inArray(appointments.status, ['confirmed', 'checked_in', 'completed', 'no_show'])),
    a_venir: and(gte(appointments.startsAt, now), eq(appointments.status, 'confirmed')),
    tous: undefined,
  }[view];
  const rows = await getDb().select({ a: appointments, resource: garageResources.name }).from(appointments)
    .leftJoin(garageResources, eq(garageResources.id, appointments.resourceId)).where(and(where, visibleTo(actor)))
    .orderBy(view === 'tous' ? desc(appointments.startsAt) : asc(appointments.startsAt)).limit(200);
  const services = await servicesByAppointment(rows.map((r) => r.a.id));
  return rows.map((r) => ({ ...r.a, resource: r.resource, services: services.get(r.a.id) ?? [] }));
}

async function detail(a: Appointment) {
  const db = getDb();
  const services = await db.select({
    id: garageServices.id, name: garageServices.name, durationMinutes: garageServices.durationMinutes, requiredResourceType: garageServices.requiredResourceType,
    pricingType: garageServices.pricingType, price: garageServices.price,
  })
    .from(appointmentServices).innerJoin(garageServices, eq(garageServices.id, appointmentServices.serviceId)).where(eq(appointmentServices.appointmentId, a.id));
  const [resource] = a.resourceId ? await db.select().from(garageResources).where(eq(garageResources.id, a.resourceId)) : [];
  const vehicle = a.customerVehicleId ? (await listCustomerVehicles(a.customerId)).find((v) => v.id === a.customerVehicleId) : undefined;
  const vehicleLabel = vehicle ? [vehicle.nickname, vehicle.label, vehicle.registrationPlate].filter(Boolean).join(' · ') : a.vehicleText;
  return { ...a, services, resource: resource ?? null, vehicleLabel };
}

export async function getAppointment(actor: Actor, id: string) {
  requirePermission(actor, 'garage.read');
  const [a] = await getDb().select().from(appointments).where(and(eq(appointments.id, id), visibleTo(actor)));
  if (!a) return null;
  const changes = await getDb().select().from(appointmentStatusHistory)
    .where(eq(appointmentStatusHistory.appointmentId, id)).orderBy(asc(appointmentStatusHistory.createdAt));
  return { ...(await detail(a)), history: changes };
}

const isOwner = (a: Appointment, access: Access) =>
  (access.customerId !== null && a.customerId === access.customerId) || checkToken('appointment', a.id, access.token);

/** Accès client : propriétaire connecté ou lien reçu (jeton). */
export async function getAppointmentForCustomer(number: string, access: Access) {
  const [a] = await getDb().select().from(appointments).where(eq(appointments.number, number.toUpperCase()));
  if (!a || !isOwner(a, access)) return null;
  const notice = await getSetting('garage.cancel_notice_hours');
  return { ...(await detail(a)), token: appointmentToken(a.id), canCancel: customerCanCancel(a, notice, new Date()), cancelNoticeHours: notice };
}

export async function listCustomerAppointments(customerId: string) {
  const rows = await getDb().select().from(appointments).where(eq(appointments.customerId, customerId)).orderBy(desc(appointments.startsAt)).limit(50);
  const services = await servicesByAppointment(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, services: services.get(r.id) ?? [] }));
}

async function customerAppointment(tx: Transaction, number: string, access: Access) {
  const [a] = await tx.select().from(appointments).where(eq(appointments.number, number.toUpperCase())).for('update');
  if (!a || !isOwner(a, access)) throw new AppError('NOT_FOUND', 'Rendez-vous introuvable.');
  return a;
}

/** Réponse du client à un nouvel horaire proposé par le garage. */
export async function respondToProposal(number: string, access: Access, accept: boolean): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockPlanning(tx);
    const a = await customerAppointment(tx, number, access);
    if (a.status !== 'proposed' || !a.proposedStartsAt || !a.proposedEndsAt) throw new AppError('PRECONDITION_FAILED', 'Aucune proposition en attente.');
    if (accept) {
      await confirmOn(tx, a, a.proposedStartsAt, a.proposedEndsAt, null, null);
    } else {
      const reason = 'Horaire proposé refusé par le client';
      const [row] = await tx.update(appointments).set({ status: 'cancelled', cancellationReason: reason, proposedStartsAt: null, proposedEndsAt: null })
        .where(eq(appointments.id, a.id)).returning();
      await history(tx, a.id, 'proposed', 'cancelled', null, reason);
      await notifyCustomer(tx, row!, 'appointment.changed', { detail: 'Vous avez refusé l’horaire proposé : la demande est annulée. Vous pouvez reprendre rendez-vous en ligne.' });
    }
    await recordAudit(tx, { actor: { type: 'system' }, action: accept ? 'appointment.proposal_accepted' : 'appointment.proposal_declined', entityType: 'appointment', entityId: a.id });
  });
}

export async function cancelMyAppointment(number: string, access: Access): Promise<void> {
  await getDb().transaction(async (tx) => {
    const a = await customerAppointment(tx, number, access);
    const notice = await getSetting('garage.cancel_notice_hours', tx);
    if (!customerCanCancel(a, notice, new Date())) {
      throw new AppError('PRECONDITION_FAILED', notice
        ? `L’annulation en ligne est possible jusqu’à ${notice} h avant le rendez-vous. Appelez le garage.`
        : 'Ce rendez-vous ne peut plus être annulé en ligne.');
    }
    const [row] = await tx.update(appointments).set({ status: 'cancelled', cancellationReason: 'Annulé par le client', proposedStartsAt: null, proposedEndsAt: null })
      .where(eq(appointments.id, a.id)).returning();
    await history(tx, a.id, a.status, 'cancelled', null, 'Annulé par le client');
    await recordAudit(tx, { actor: { type: 'system' }, action: 'appointment.cancelled_by_customer', entityType: 'appointment', entityId: a.id });
    await notifyCustomer(tx, row!, 'appointment.changed', { detail: `Votre rendez-vous du ${appointmentDate(a.startsAt)} est annulé.` });
  });
}

export async function countPendingAppointments(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(appointments).where(eq(appointments.status, 'requested'));
  return row?.n ?? 0;
}

/** Rappels : rendez-vous confirmés qui commencent dans le délai réglé, une seule fois chacun. */
export async function sendAppointmentReminders(now = new Date()): Promise<number> {
  const hours = await getSetting('garage.reminder_hours');
  if (!hours) return 0;
  return getDb().transaction(async (tx) => {
    const due = await tx.select().from(appointments).where(and(
      eq(appointments.status, 'confirmed'), isNull(appointments.reminderSentAt),
      gte(appointments.startsAt, now), lte(appointments.startsAt, new Date(now.getTime() + hours * 3600_000)),
    )).for('update', { skipLocked: true });
    for (const a of due) {
      await tx.update(appointments).set({ reminderSentAt: now }).where(eq(appointments.id, a.id));
      await notify(tx, {
        event: 'appointment.reminder', to: { email: a.contactEmail, phone: a.contactPhone, customerId: a.customerId },
        dedupeKey: `appointment:${a.id}:reminder:${a.startsAt.getTime()}`,
        data: { name: a.contactName, number: a.number, date: appointmentDate(a.startsAt) },
      });
    }
    return due.length;
  });
}
