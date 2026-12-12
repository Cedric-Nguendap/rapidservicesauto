import { describe, expect, it } from 'vitest';
import { checkService, formatDuration } from './services';

describe('prestations', () => {
  it('exige un prix sauf sur devis, et une durée pour la réservation en ligne', () => {
    expect(checkService({ pricingType: 'fixed', price: 25_000n, durationMinutes: 60, bookableOnline: true })).toEqual({});
    expect(checkService({ pricingType: 'on_quote', price: null, durationMinutes: null, bookableOnline: false })).toEqual({});
    expect(Object.keys(checkService({ pricingType: 'indicative', price: null, durationMinutes: null, bookableOnline: true }))).toEqual(['price', 'durationMinutes']);
    expect(checkService({ pricingType: 'on_quote', price: 10n, durationMinutes: 30, bookableOnline: false }).price).toBeDefined();
  });

  it('formate les durées', () => {
    expect(formatDuration(45)).toBe('45 min');
    expect(formatDuration(60)).toBe('1 h');
    expect(formatDuration(90)).toBe('1 h 30');
    expect(formatDuration(null)).toBeNull();
  });
});
