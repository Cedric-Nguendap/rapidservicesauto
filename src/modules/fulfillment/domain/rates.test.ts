import { describe, expect, it } from 'vitest';
import { quoteShipping, validateRule, type RateRule } from './rates';

const rule = (over: Partial<RateRule>): RateRule => ({
  id: 'r', ruleType: 'flat', minWeightG: null, maxWeightG: null, minAmount: null, maxAmount: null, fee: 2000n, freeAboveAmount: null, priority: 0, isActive: true, ...over,
});

describe('tarif de livraison', () => {
  it('retient la règle applicable de plus haute priorité', () => {
    const rules = [rule({ id: 'forfait' }), rule({ id: 'lourd', ruleType: 'by_weight', minWeightG: 10_000, fee: 5000n, priority: 10 })];
    expect(quoteShipping(rules, { amount: 10_000n, weightG: 2_000 })).toMatchObject({ ruleId: 'forfait', fee: 2000n });
    expect(quoteShipping(rules, { amount: 10_000n, weightG: 12_000 })).toMatchObject({ ruleId: 'lourd', fee: 5000n });
  });

  it('offre la livraison au-delà du seuil et ignore les règles inactives', () => {
    const rules = [rule({ freeAboveAmount: 50_000n }), rule({ id: 'off', fee: 0n, priority: 99, isActive: false })];
    expect(quoteShipping(rules, { amount: 49_999n, weightG: 0 })!.fee).toBe(2000n);
    expect(quoteShipping(rules, { amount: 50_000n, weightG: 0 })!.fee).toBe(0n);
  });

  it('enchaîne les tranches de montant sans chevauchement et refuse une commande non couverte', () => {
    const rules = [
      rule({ id: 'petit', ruleType: 'by_order_amount', maxAmount: 20_000n, fee: 3000n }),
      rule({ id: 'moyen', ruleType: 'by_order_amount', minAmount: 20_000n, maxAmount: 100_000n, fee: 1500n }),
    ];
    expect(quoteShipping(rules, { amount: 20_000n, weightG: 0 })!.ruleId).toBe('moyen');
    expect(quoteShipping(rules, { amount: 100_000n, weightG: 0 })).toBeNull();
  });

  it('valide les bornes', () => {
    expect(validateRule({ ...rule({ ruleType: 'by_weight' }) })).toHaveProperty('minWeightG');
    expect(validateRule({ ...rule({ ruleType: 'by_order_amount', minAmount: 10n, maxAmount: 5n }) })).toHaveProperty('maxAmount');
    expect(validateRule(rule({}))).toEqual({});
  });
});
