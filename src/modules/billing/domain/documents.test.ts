import { describe, expect, it } from 'vitest';
import { checkInvoiceTotals, creditableAmount, invoiceTax, taxFromInclusive } from './documents';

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
    const noVat = { rateBps: null, pricesIncludeTax: false };
    expect(checkInvoiceTotals([line, { ...line, lineType: 'discount', lineTotal: -1_000n }], 4_000n, noVat)).toBeNull();
    expect(checkInvoiceTotals([line], 4_000n, noVat)).toMatch(/ne correspondent pas/);
    expect(checkInvoiceTotals([], 0n, noVat)).toMatch(/au moins une ligne/);
  });

  it('ajoute la TVA aux lignes hors taxes, la garde incluse pour un document antérieur', () => {
    const line = { lineType: 'part' as const, description: 'Pièce', sku: 'X', quantity: '1', unitPrice: 5_000n, lineTotal: 5_000n, revenueCategory: 'parts' as const };
    expect(checkInvoiceTotals([line], 5_900n, { rateBps: 1800, pricesIncludeTax: false })).toBeNull();
    expect(checkInvoiceTotals([line], 5_000n, { rateBps: 1800, pricesIncludeTax: false })).toMatch(/ne correspondent pas/);
    expect(checkInvoiceTotals([line], 5_000n, { rateBps: 1800, pricesIncludeTax: true })).toBeNull();
    expect(invoiceTax([line], { rateBps: 1800, pricesIncludeTax: false })).toEqual({ net: 5_000n, tax: 900n, total: 5_900n });
  });

  it('borne le montant restant pour un avoir', () => {
    expect(creditableAmount(10_000n, 4_000n)).toBe(6_000n);
    expect(creditableAmount(10_000n, 12_000n)).toBe(0n);
  });
});
