import { describe, expect, it } from 'vitest';
import { f, normalizePhone, slugify } from './validation';

describe('normalizePhone', () => {
  it.each([
    ['077 00 00 00', '+24177000000'],
    ['+241 77 00 00 00', '+24177000000'],
    ['+241077000000', '+24177000000'],
    ['00241 77000000', '+24177000000'],
    ['+33 6 12 34 56 78', '+33612345678'],
  ])('%s → %s', (input, expected) => expect(normalizePhone(input)).toBe(expected));
  it.each(['123', 'abc', '+2417700'])('refuse %s', (input) => expect(normalizePhone(input)).toBeNull());
});

describe('champs', () => {
  it('lit un montant avec espaces et refuse les décimales', () => {
    expect(f.amount().parse('26 100')).toBe(26100n);
    expect(f.amount().safeParse('26,5').success).toBe(false);
    expect(f.optAmount().parse(undefined)).toBeNull();
  });
  it('génère des slugs sans accents', () => expect(slugify('Étrier de frein — Ø 296')).toBe('etrier-de-frein-o-296'.replace('-o-', '-')));
});
