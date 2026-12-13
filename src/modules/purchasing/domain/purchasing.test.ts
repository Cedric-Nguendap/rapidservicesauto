import { describe, expect, it } from 'vitest';
import { checkReceipt, normalizeCode, orderTotal, statusAfterReceipt, suggestedQuantity } from './purchasing';

const lines = [
  { id: 'a', quantityOrdered: 10, quantityReceived: 4 },
  { id: 'b', quantityOrdered: 2, quantityReceived: 0 },
];

describe('achats', () => {
  it('contrôle les quantités reçues', () => {
    expect(checkReceipt(lines, new Map([['a', 6], ['b', 0]]))).toEqual({ errors: {}, problem: null });
    expect(checkReceipt(lines, new Map([['a', 7]])).errors).toEqual({ a: 'Au plus 6' });
    expect(checkReceipt(lines, new Map([['a', 1.5]])).errors).toEqual({ a: 'Quantité invalide' });
    expect(checkReceipt(lines, new Map([['z', 1]])).errors).toEqual({ z: 'Ligne inconnue' });
    expect(checkReceipt(lines, new Map([['a', 0]])).problem).toBe('Indiquez au moins une quantité reçue.');
  });

  it('déduit le statut après réception', () => {
    expect(statusAfterReceipt(lines)).toBe('partially_received');
    expect(statusAfterReceipt([{ quantityOrdered: 3, quantityReceived: 3 }])).toBe('received');
  });

  it('propose de remonter à deux fois le seuil, moins ce qui est déjà commandé', () => {
    expect(suggestedQuantity({ available: 1, threshold: 5, incoming: 0 })).toBe(9);
    expect(suggestedQuantity({ available: 1, threshold: 5, incoming: 6 })).toBe(3);
    expect(suggestedQuantity({ available: 0, threshold: 2, incoming: 10 })).toBe(0);
  });

  it('calcule le total et normalise le code', () => {
    expect(orderTotal([{ quantityOrdered: 3, unitCost: 2_500n }, { quantityOrdered: 1, unitCost: 1_000n }])).toBe(8_500n);
    expect(normalizeCode('  total lbv ')).toBe('TOTAL-LBV');
  });
});
