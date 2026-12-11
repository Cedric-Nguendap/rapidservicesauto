import { describe, expect, it } from 'vitest';
import { z } from 'zod';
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
  it('lit une case à cocher absente comme décochée', () => {
    const schema = z.object({ direct: f.bool() });
    expect(schema.parse({})).toEqual({ direct: false });
    expect(schema.parse({ direct: 'on' })).toEqual({ direct: true });
    expect(schema.parse({ direct: '1' })).toEqual({ direct: true });
  });
  it('accepte un entier facultatif absent et refuse un entier hors bornes', () => {
    expect(f.optInt(1, 99).parse(undefined)).toBeNull();
    expect(f.optInt(1, 99).parse('')).toBeNull();
    expect(f.optInt(1, 99).parse('3')).toBe(3);
    expect(f.optInt(1, 99).safeParse('120').success).toBe(false);
    expect(f.optInt(1, 99).safeParse('abc').success).toBe(false);
  });
  it('génère des slugs sans accents', () => expect(slugify('Étrier de frein — Ø 296')).toBe('etrier-de-frein-o-296'.replace('-o-', '-')));
});
