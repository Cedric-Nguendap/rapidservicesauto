import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/platform/db/client';
import { systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { businessHours, garageResources } from './infra/schema';
import {
  addClosure, deleteClosure, getAvailability, getOpeningHours, getPublicService, listClosures, listPublicServices, localInstant, saveOpeningHours,
  saveResource, saveService, type ServiceInput,
} from './index';

const root = systemActor('test');
const viewer: Actor = { type: 'user', userId: null as unknown as string, name: 'Lecteur', isStaff: true, permissions: new Set(['garage.read']) };
const SETTINGS = ['garage.booking_enabled', 'garage.slot_minutes', 'garage.min_notice_hours', 'garage.max_days_ahead'] as const;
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
