import { describe, expect, it } from 'vitest';
import { changePercent, lastWeekStarts, periodRange, startOfLocalDay } from './period';

describe('périodes du tableau de bord', () => {
  it('commence la journée à minuit, heure de Libreville', () => {
    expect(startOfLocalDay(new Date('2026-12-12T00:30:00Z')).toISOString()).toBe('2026-12-11T23:00:00.000Z');
    expect(startOfLocalDay(new Date('2026-12-11T22:30:00Z')).toISOString()).toBe('2026-12-10T23:00:00.000Z');
  });

  it('calcule la période et la période précédente de même durée', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const r = periodRange('7j', now);
    expect(r.from.toISOString()).toBe('2026-12-05T10:00:00.000Z');
    expect(r.prevFrom.toISOString()).toBe('2026-11-28T10:00:00.000Z');
    expect(periodRange('jour', now).from.toISOString()).toBe('2026-12-11T23:00:00.000Z');
  });

  it('exprime l’évolution en pour cent, sans objet si la base est vide', () => {
    expect(changePercent(112n, 100n)).toBe(12);
    expect(changePercent(50n, 200n)).toBe(-75);
    expect(changePercent(10n, 0n)).toBeNull();
  });

  it('liste les lundis des dernières semaines', () => {
    // Samedi 12 décembre 2026 → semaine du lundi 7.
    expect(lastWeekStarts(new Date('2026-12-12T10:00:00Z'), 3)).toEqual(['2026-11-23', '2026-11-30', '2026-12-07']);
  });
});
