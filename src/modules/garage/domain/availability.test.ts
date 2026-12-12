import { describe, expect, it } from 'vitest';
import { addDays, checkOpeningHours, computeAvailability, isoWeekday, localDay, localInstant, type AvailabilityInput } from './availability';

const MONDAY = '2027-01-04';
const hm = (d: Date) => new Date(d.getTime() + 3600_000).toISOString().slice(11, 16);

const base = (over: Partial<AvailabilityInput> = {}): AvailabilityInput => ({
  hours: [{ weekday: 1, opensAt: '08:00', closesAt: '12:00' }, { weekday: 1, opensAt: '14:00', closesAt: '17:00' }],
  closures: [], bookings: [], resourceIds: ['pont-1'], durationMinutes: 60, stepMinutes: 30,
  earliest: new Date('2027-01-01T00:00:00Z'), firstDay: MONDAY, lastDay: MONDAY, ...over,
});

describe('dates locales (UTC+1)', () => {
  it('convertit jour et heure locale en instant', () => {
    expect(localInstant(MONDAY, '08:00').toISOString()).toBe('2027-01-04T07:00:00.000Z');
    expect(localDay(new Date('2027-01-04T23:30:00Z'))).toBe('2027-01-05');
    expect(isoWeekday(MONDAY)).toBe(1);
    expect(isoWeekday('2027-01-10')).toBe(7);
    expect(addDays(MONDAY, 6)).toBe('2027-01-10');
  });
});

describe('créneaux', () => {
  it('la prestation tient dans chaque plage, au pas choisi', () => {
    const [day] = computeAvailability(base());
    expect(day!.slots.map(hm)).toEqual(['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '14:00', '14:30', '15:00', '15:30', '16:00']);
  });

  it('aucun créneau un jour fermé, ni sans poste', () => {
    expect(computeAvailability(base({ firstDay: '2027-01-05', lastDay: '2027-01-05' }))[0]!.slots).toEqual([]);
    expect(computeAvailability(base({ resourceIds: [] }))).toEqual([]);
  });

  it('respecte le délai minimum et les fermetures', () => {
    const [day] = computeAvailability(base({
      earliest: localInstant(MONDAY, '09:15'),
      closures: [{ start: localInstant(MONDAY, '14:30'), end: localInstant(MONDAY, '23:59') }],
    }));
    expect(day!.slots.map(hm)).toEqual(['09:30', '10:00', '10:30', '11:00']);
  });

  it('un créneau reste libre tant qu’un poste compatible est libre', () => {
    const booking = { start: localInstant(MONDAY, '08:00'), end: localInstant(MONDAY, '10:00') };
    const one = computeAvailability(base({ bookings: [{ ...booking, resourceId: 'pont-1' }] }))[0]!;
    expect(one.slots.map(hm).slice(0, 2)).toEqual(['10:00', '10:30']);
    const two = computeAvailability(base({ resourceIds: ['pont-1', 'pont-2'], bookings: [{ ...booking, resourceId: 'pont-1' }] }))[0]!;
    expect(two.slots.map(hm)[0]).toBe('08:00');
    // Un rendez-vous sans poste attribué occupe un poste quelconque.
    const unassigned = computeAvailability(base({ resourceIds: ['pont-1', 'pont-2'], bookings: [{ ...booking, resourceId: 'pont-1' }, { ...booking, resourceId: null }] }))[0]!;
    expect(unassigned.slots.map(hm)[0]).toBe('10:00');
    // Une occupation d'un poste non compatible ne gêne pas.
    const other = computeAvailability(base({ bookings: [{ ...booking, resourceId: 'banc' }] }))[0]!;
    expect(other.slots.map(hm)[0]).toBe('08:00');
  });

  it('parcourt plusieurs jours', () => {
    const days = computeAvailability(base({ lastDay: addDays(MONDAY, 7) }));
    expect(days.map((d) => d.slots.length)).toEqual([12, 0, 0, 0, 0, 0, 0, 12]);
  });
});

describe('grille horaire', () => {
  it('refuse les plages inversées ou qui se chevauchent', () => {
    expect(checkOpeningHours(base().hours)).toBeNull();
    expect(checkOpeningHours([{ weekday: 2, opensAt: '12:00', closesAt: '08:00' }])).toMatch(/Mardi/);
    expect(checkOpeningHours([{ weekday: 3, opensAt: '08:00', closesAt: '12:00' }, { weekday: 3, opensAt: '11:00', closesAt: '15:00' }])).toMatch(/chevauchent/);
    expect(checkOpeningHours([{ weekday: 8, opensAt: '08:00', closesAt: '12:00' }])).toMatch(/invalide/);
  });
});
