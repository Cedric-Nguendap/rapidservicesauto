import { describe, expect, it } from 'vitest';
import { checkInvoiceTotals, creditableAmount, taxFromInclusive } from './documents';

describe('documents comptables', () => {
  it('extrait la taxe incluse et l’arrondit au franc', () => {
    expect(taxFromInclusive(11_800n, 1800)).toBe(1_800n);
    expect(taxFromInclusive(19_000n, 1800)).toBe(2_898n); // 2898,305…
    expect(taxFromInclusive(10_001n, 1800)).toBe(1_526n); // 1525,57…
    expect(taxFromInclusive(19_000n, null)).toBe(0n);
    expect(taxFromInclusive(0n, 1800)).toBe(0n);
  });

  it('vérifie la cohérence des lignes et du total', () => {
    const line = { lineType: 'part' as const, description: 'Pièce', sku: 'X', quantity: '1', unitPrice: 5_000n, lineTotal: 5_000n, revenueCategory: 'parts' as const };
    expect(checkInvoiceTotals([line, { ...line, lineType: 'discount', lineTotal: -1_000n }], 4_000n)).toBeNull();
    expect(checkInvoiceTotals([line], 4_000n)).toMatch(/ne correspondent pas/);
    expect(checkInvoiceTotals([], 0n)).toMatch(/au moins une ligne/);
  });

  it('borne le montant restant pour un avoir', () => {
    expect(creditableAmount(10_000n, 4_000n)).toBe(6_000n);
    expect(creditableAmount(10_000n, 12_000n)).toBe(0n);
  });
});
