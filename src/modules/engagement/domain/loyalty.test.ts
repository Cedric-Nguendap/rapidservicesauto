import { describe, expect, it } from 'vitest';
import { checkRedeem, pointsFor, pointsToReverse, pointsValue } from './loyalty';

const rules = { spendPerPoint: 1_000, pointValue: 10 };

describe('fidélité', () => {
  it('gagne un point par tranche entière dépensée', () => {
    expect(pointsFor(25_999n, rules)).toBe(25);
    expect(pointsFor(999n, rules)).toBe(0);
    expect(pointsFor(0n, rules)).toBe(0);
    expect(pointsFor(-5_000n, rules)).toBe(0);
  });

  it('retire les points au prorata du remboursement, sans passer sous zéro', () => {
    expect(pointsToReverse(10_000n, rules, 25, 100)).toBe(10);
    // Jamais plus que ce que la commande a rapporté…
    expect(pointsToReverse(50_000n, rules, 25, 100)).toBe(25);
    // …ni plus que le solde (points déjà convertis).
    expect(pointsToReverse(10_000n, rules, 25, 4)).toBe(4);
    expect(pointsToReverse(10_000n, rules, 0, 100)).toBe(0);
  });

  it('contrôle les conversions et calcule leur valeur', () => {
    expect(checkRedeem(100, 150, 100)).toBeNull();
    expect(checkRedeem(50, 150, 100)).toMatch(/au moins 100/);
    expect(checkRedeem(200, 150, 100)).toMatch(/assez/);
    expect(checkRedeem(1.5, 150, 1)).toMatch(/entier/);
    expect(pointsValue(150, rules)).toBe(1_500n);
  });
});
