import { describe, expect, it } from 'vitest';
import { failureLabel, maskMsisdn, nextCheckDelayMs, toMsisdn } from './labels';

describe('paiements : utilitaires', () => {
  it('normalise les numéros gabonais au format PawaPay', () => {
    expect(toMsisdn('+241 77 12 34 56')).toBe('24177123456');
    expect(toMsisdn('077 12 34 56')).toBe('24177123456');
    expect(toMsisdn('12345')).toBeNull();
    expect(maskMsisdn('24177123456')).toBe('24177•••56');
  });
  it('espace les vérifications puis s’arrête', () => {
    expect(nextCheckDelayMs(0)).toBe(10_000);
    expect(nextCheckDelayMs(30 * 60_000)).toBe(120_000);
    expect(nextCheckDelayMs(25 * 3_600_000)).toBeNull();
    expect(failureLabel('INSUFFICIENT_BALANCE')).toMatch(/solde/);
    expect(failureLabel('XYZ')).toMatch(/pas abouti/);
  });
});
