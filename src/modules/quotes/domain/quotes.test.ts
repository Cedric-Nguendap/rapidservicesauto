import { describe, expect, it } from 'vitest';
import { checkLines, isExpired, lineTotal, quantityHundredths, quoteTotals, type QuoteLineInput } from './quotes';

const line = (over: Partial<QuoteLineInput>): QuoteLineInput => ({
  lineType: 'labor', description: 'Main-d’œuvre', quantity: '1', unitPrice: 10_000n, serviceId: null, variantId: null, ...over,
});

describe('lignes de devis', () => {
  it('lit les quantités décimales', () => {
    expect(quantityHundredths('1.5')).toBe(150n);
    expect(quantityHundredths('2,25')).toBe(225n);
    expect(quantityHundredths('3')).toBe(300n);
    expect(quantityHundredths('0')).toBeNull();
    expect(quantityHundredths('1.234')).toBeNull();
    expect(quantityHundredths('-1')).toBeNull();
  });

  it('arrondit chaque ligne au franc et soustrait les remises', () => {
    expect(lineTotal(line({ quantity: '1.5', unitPrice: 12_001n }))).toBe(18_002n); // 18 001,5 → 18 002
    expect(lineTotal(line({ lineType: 'discount', quantity: '1', unitPrice: 2_000n }))).toBe(-2_000n);
  });

  it('totalise par nature', () => {
    const totals = quoteTotals([
      line({ quantity: '1.5', unitPrice: 10_000n }),
      line({ lineType: 'part', quantity: '2', unitPrice: 18_500n }),
      line({ lineType: 'fee', quantity: '1', unitPrice: 1_000n }),
      line({ lineType: 'discount', quantity: '1', unitPrice: 5_000n }),
    ]);
    expect(totals).toEqual({ labor: 15_000n, parts: 37_000n, fees: 1_000n, discount: 5_000n, grandTotal: 48_000n });
  });

  it('signale les lignes incomplètes', () => {
    expect(checkLines([line({}), line({ description: ' ' }), line({ quantity: 'abc' })])).toEqual({ 1: 'Désignation obligatoire', 2: 'Quantité invalide' });
  });

  it('un devis reste valable jusqu’à sa date incluse', () => {
    expect(isExpired('2027-01-10', '2027-01-10')).toBe(false);
    expect(isExpired('2027-01-10', '2027-01-11')).toBe(true);
  });
});
