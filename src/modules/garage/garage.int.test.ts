import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/platform/db/client';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { appointments, businessHours, garageResources } from './infra/schema';
import {
  addClosure, bookAppointment, cancelMyAppointment, changeAppointmentStatus, confirmAppointment, createStaffAppointment, deleteClosure, getAppointment,
  getAppointmentForCustomer, getAvailability, proposeAppointment, respondToProposal, sendAppointmentReminders, getOpeningHours, getPublicService, listClosures, listPublicServices, localInstant, saveOpeningHours,
  saveResource, saveService, type ServiceInput,
} from './index';

const root = systemActor('test');
const viewer: Actor = { type: 'user', userId: null as unknown as string, name: 'Lecteur', isStaff: true, permissions: new Set(['garage.read']) };
const SETTINGS = ['garage.booking_enabled', 'garage.slot_minutes', 'garage.min_notice_hours', 'garage.max_days_ahead', 'garage.reminder_hours', 'garage.cancel_notice_hours'] as const;
// Lundi 4 janvier 2027, 07:00 à Libreville.
const NOW = localInstant('2027-01-04', '07:00');

const service = (over: Partial<ServiceInput> = {}): ServiceInput => ({
  id: null, name: 'Vidange test', slug: null, shortDescription: 'Huile et filtre', description: null, pricingType: 'indicative', price: 25_000n,
  durationMinutes: 60, conditions: null, bookableOnline: true, requiredResourceType: 'lift', isActive: true, position: 0, ...over,
});

let vidange: string;
let diagnostic: string;
let liftA: string;

beforeAll(async () => {
  await getDb().delete(appointments);
  await getDb().delete(businessHours);
  await getDb().delete(garageResources);
  vidange = await saveService(root, service());
  diagnostic = await saveService(root, service({ name: 'Diagnostic test', pricingType: 'fixed', price: 15_000n, durationMinutes: 30, requiredResourceType: 'diagnostic_station' }));
  liftA = await saveResource(root, { id: null, name: 'Pont A', type: 'lift', isActive: true, position: 0 });
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, [...SETTINGS]));
  await getDb().delete(businessHours);
});

describe('prestations', () => {
  it('valide les règles et réserve l’écriture aux gestionnaires', async () => {
    await expect(saveService(root, service({ pricingType: 'fixed', price: null }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(saveService(viewer, service())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const onQuote = await saveService(root, service({ name: 'Carrosserie test', pricingType: 'on_quote', price: 99n, bookableOnline: false, durationMinutes: null }));
    const all = await listPublicServices();
    expect(all.find((s) => s.id === onQuote)?.price).toBeNull();
  });

  it('une prestation désactivée disparaît du site', async () => {
    const id = await saveService(root, service({ name: 'Ancienne prestation test', isActive: false }));
    expect((await listPublicServices()).some((s) => s.id === id)).toBe(false);
    const slug = (await listPublicServices()).find((s) => s.id === vidange)!.slug;
    expect((await getPublicService(slug))?.id).toBe(vidange);
  });
});

describe('planning', () => {
  it('enregistre la grille horaire et refuse les chevauchements', async () => {
    await expect(saveOpeningHours(root, [{ weekday: 1, opensAt: '08:00', closesAt: '12:00' }, { weekday: 1, opensAt: '11:00', closesAt: '13:00' }]))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await saveOpeningHours(root, [{ weekday: 1, opensAt: '08:00', closesAt: '12:00' }, { weekday: 1, opensAt: '14:00', closesAt: '16:00' }]);
    expect(await getOpeningHours()).toEqual([{ weekday: 1, opensAt: '08:00', closesAt: '12:00' }, { weekday: 1, opensAt: '14:00', closesAt: '16:00' }]);
  });

  it('ne propose rien tant que la prise de rendez-vous n’est pas configurée', async () => {
    const result = await getAvailability({ serviceIds: [vidange], now: NOW });
    expect(result).toMatchObject({ status: 'unavailable' });
  });

  it('calcule les créneaux selon les réglages, les fermetures et le type de poste', async () => {
    const actor = toAuditActor(root);
    await updateSetting('garage.slot_minutes', 60, actor);
    await updateSetting('garage.min_notice_hours', 2, actor);
    await updateSetting('garage.max_days_ahead', 14, actor);
    await updateSetting('garage.booking_enabled', true, actor);

    const result = await getAvailability({ serviceIds: [vidange], firstDay: '2027-01-04', days: 1, now: NOW });
    expect(result.status).toBe('ok');
    const slots = result.status === 'ok' ? result.days[0]!.slots.map((d) => d.toISOString()) : [];
    // Délai de 2 h depuis 07:00 → premier créneau à 09:00 (heure locale), la prestation finit avant la fermeture.
    expect(slots).toEqual(['08:00', '09:00', '10:00', '13:00', '14:00'].map((h) => `2027-01-04T${h}:00.000Z`));

    const closure = await addClosure(root, { startsAt: localInstant('2027-01-04', '13:00'), endsAt: localInstant('2027-01-04', '23:00'), reason: 'Inventaire (test)' });
    const closed = await getAvailability({ serviceIds: [vidange], firstDay: '2027-01-04', days: 1, now: NOW });
    expect(closed.status === 'ok' && closed.days[0]!.slots.length).toBe(3);
    await deleteClosure(root, closure);
    expect((await listClosures(NOW)).some((c) => c.id === closure)).toBe(false);

    // Aucun poste de diagnostic : la prestation n'est pas réservable.
    expect(await getAvailability({ serviceIds: [diagnostic], now: NOW })).toMatchObject({ status: 'unavailable' });
    // Deux types de poste différents dans un même rendez-vous : refusé.
    await saveResource(root, { id: null, name: 'Banc test', type: 'diagnostic_station', isActive: true, position: 1 });
    expect(await getAvailability({ serviceIds: [vidange, diagnostic], now: NOW })).toMatchObject({ status: 'unavailable' });
    // Le poste désactivé ne compte plus.
    await saveResource(root, { id: liftA, name: 'Pont A', type: 'lift', isActive: false, position: 0 });
    expect(await getAvailability({ serviceIds: [vidange], now: NOW })).toMatchObject({ status: 'unavailable' });
  });
});

describe('rendez-vous', () => {
  // Lundi 4 janvier 2027 : hors horizon par défaut, élargi pour ces tests (la réservation se fait « maintenant »).
  const at = (h: string) => localInstant('2027-01-04', h);
  const guest = { customerId: null, userId: null };
  const booking = (startsAt: Date) => ({
    serviceIds: [vidange], startsAt, contactName: 'Client RDV test', contactPhone: '+24177000001', contactEmail: null,
    customerVehicleId: null, vehicleText: 'Toyota Hilux 2018', problemDescription: 'Bruit au freinage',
  });

  beforeAll(async () => {
    const actor = toAuditActor(root);
    await updateSetting('garage.max_days_ahead', 365, actor);
    await saveResource(root, { id: liftA, name: 'Pont A', type: 'lift', isActive: true, position: 0 });
  });

  it('réserve un créneau libre et refuse un créneau déjà pris', async () => {
    const first = await bookAppointment(guest, booking(at('09:00')));
    expect(first.number).toMatch(/^RDV-\d{4}-\d{6}$/);
    const seen = await getAppointmentForCustomer(first.number, { customerId: null, token: first.token });
    expect(seen).toMatchObject({ status: 'requested', vehicleLabel: 'Toyota Hilux 2018' });
    expect(await getAppointmentForCustomer(first.number, { customerId: null, token: 'faux' })).toBeNull();
    // Un seul pont actif : la demande en attente occupe le créneau.
    await expect(bookAppointment(guest, booking(at('09:00')))).rejects.toMatchObject({ code: 'CONFLICT' });
    // Un horaire hors grille n'est jamais accepté.
    await expect(bookAppointment(guest, booking(at('12:30')))).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('la base interdit deux rendez-vous confirmés sur le même poste au même moment', async () => {
    const { id, number } = await bookAppointment(guest, booking(at('14:00')));
    await confirmAppointment(root, id, null);
    expect((await getAppointment(root, id))?.resource?.id).toBe(liftA);
    await expect(createStaffAppointment(root, {
      customerId: null, contactName: 'Client comptoir test', contactPhone: '+24177000002', contactEmail: null, vehicleText: null,
      serviceIds: [vidange], startsAt: at('14:30'), resourceId: liftA, problemDescription: null, internalNotes: null, source: 'phone',
    })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(changeAppointmentStatus(root, id, 'completed', null)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await changeAppointmentStatus(root, id, 'checked_in', null);
    await changeAppointmentStatus(root, id, 'completed', null);
    expect((await getAppointmentForCustomer(number, { customerId: null, token: null }))).toBeNull();
  });

  it('le client accepte un autre horaire proposé, puis annule', async () => {
    const { id, number, token } = await bookAppointment(guest, booking(at('10:00')));
    await proposeAppointment(root, id, at('11:00'), 'Pont occupé le matin.');
    const busy = await getAvailability({ serviceIds: [vidange], firstDay: '2027-01-04', days: 1 });
    const free = busy.status === 'ok' ? busy.days[0]!.slots.map((d) => d.getTime()) : [];
    expect(free).toContain(at('10:00').getTime());
    expect(free).not.toContain(at('11:00').getTime());

    await respondToProposal(number, { customerId: null, token }, true);
    const confirmed = await getAppointment(root, id);
    expect(confirmed).toMatchObject({ status: 'confirmed', proposedStartsAt: null });
    expect(confirmed?.startsAt.getTime()).toBe(at('11:00').getTime());
    await expect(respondToProposal(number, { customerId: null, token }, true)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    await cancelMyAppointment(number, { customerId: null, token });
    expect((await getAppointment(root, id))?.status).toBe('cancelled');
    expect((await getAppointment(root, id))?.history.map((h) => h.toStatus)).toEqual(['requested', 'proposed', 'confirmed', 'cancelled']);
  });

  it('envoie un seul rappel par rendez-vous confirmé', async () => {
    await updateSetting('garage.reminder_hours', 24, toAuditActor(root));
    const now = new Date();
    const startsAt = new Date(now.getTime() + 3 * 3600_000);
    await createStaffAppointment(root, {
      customerId: null, contactName: 'Client rappel test', contactPhone: '+24177000003', contactEmail: null, vehicleText: null,
      serviceIds: [vidange], startsAt, resourceId: null, problemDescription: null, internalNotes: null, source: 'counter',
    });
    expect(await sendAppointmentReminders(now)).toBeGreaterThanOrEqual(1);
    expect(await sendAppointmentReminders(now)).toBe(0);
  });
});