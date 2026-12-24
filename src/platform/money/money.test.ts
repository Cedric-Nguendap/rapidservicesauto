import { describe, expect, it } from 'vitest';
import {
  formatNumber,
  add,
  allocate,
  compare,
  format,
  money,
  MoneyError,
  multiply,
  multiplyDecimal,
  percentageOf,
  roundHalfUp,
  subtract,
  sum,
  toJSON,
} from './index';

describe('money', () => {
  it('construit un montant entier en XAF', () => {
    expect(money(26100)).toEqual({ amount: 26100n, currency: 'XAF' });
    expect(money('45000').amount).toBe(45000n);
  });

  it('refuse les montants non entiers (jamais de flottant)', () => {
    expect(() => money(10.5)).toThrow(MoneyError);
    expect(() => money('10,5')).toThrow(MoneyError);
    expect(() => money(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
  });

  it('additionne, soustrait et somme sans perte', () => {
    expect(add(money(38250), money(6500)).amount).toBe(44750n);
    expect(subtract(money(29000), money(2900)).amount).toBe(26100n);
    expect(sum([money(1), money(2), money(3)]).amount).toBe(6n);
    expect(compare(money(1), money(2))).toBe(-1);
  });

  it('multiplie par une quantité entière', () => {
    expect(multiply(money(26100), 3).amount).toBe(78300n);
    expect(() => multiply(money(100), 1.5)).toThrow(MoneyError);
  });

  it('multiplie par une quantité décimale avec arrondi demi vers le haut', () => {
    // 1,5 h × 15 000 = 22 500
    expect(multiplyDecimal(money(15000), '1.5').amount).toBe(22500n);
    // 0,33 h × 1 001 = 330,33 → 330
    expect(multiplyDecimal(money(1001), '0.33').amount).toBe(330n);
    // 0,5 × 1 001 = 500,5 → 501 (demi vers le haut)
    expect(multiplyDecimal(money(1001), '0,5').amount).toBe(501n);
    expect(() => multiplyDecimal(money(100), '1.234')).toThrow(MoneyError);
  });

  it('calcule un pourcentage en points de base', () => {
    expect(percentageOf(money(29000), 1000).amount).toBe(2900n); // 10 %
    expect(percentageOf(money(1005), 1000).amount).toBe(101n); // 100,5 → 101
  });

  it('arrondit symétriquement les valeurs négatives', () => {
    expect(roundHalfUp(5n, 2n)).toBe(3n);
    expect(roundHalfUp(-5n, 2n)).toBe(-3n);
    expect(roundHalfUp(4n, 3n)).toBe(1n);
  });

  it('répartit un montant sans perdre ni créer d’unité', () => {
    const parts = allocate(money(100), [1n, 1n, 1n]);
    expect(parts.map((part) => part.amount)).toEqual([34n, 33n, 33n]);
    expect(sum(parts).amount).toBe(100n);

    const weighted = allocate(money(1000), [26100n, 45000n, 0n]);
    expect(sum(weighted).amount).toBe(1000n);
    expect(weighted[2]!.amount).toBe(0n);
  });

  it('refuse de mélanger les devises', () => {
    const fake = { amount: 1n, currency: 'EUR' } as never;
    expect(() => add(money(1), fake)).toThrow(MoneyError);
  });

  it('formate en francs CFA avec séparateur de milliers', () => {
    expect(format(money(26100))).toBe('26 100 FCFA');
    expect(format(money(14250000), { withSymbol: false })).toBe('14 250 000');
    expect(format(money(-500))).toBe('−500 FCFA');
    expect(format(money(0))).toBe('0 FCFA');
  });

  it('formate les nombres avec une espace insécable pleine, jamais fine', () => {
    expect(formatNumber(120000)).toBe('120\u00a0000');
    expect(formatNumber(1234567n)).toBe('1\u00a0234\u00a0567');
    expect(formatNumber(2.5, { maximumFractionDigits: 1 })).toBe('2,5');
    expect(format(money(26100))).not.toContain('\u202f');
  });

  it('sérialise en JSON sans bigint', () => {
    expect(JSON.stringify(toJSON(money(26100)))).toBe('{"amount":"26100","currency":"XAF"}');
  });
});
