import { describe, expect, it } from 'vitest';
import { checkExtraLine, invoiceTotals, toInvoiceLines, type BillableLine } from './invoicing';

const line = (over: Partial<BillableLine>): BillableLine => ({
  lineType: 'labor', description: 'Main-d’œuvre', sku: null, quantity: '1', unitPrice: 10_000n, origin: 'quote', ...over,
});

describe('facture d’atelier', () => {
  it('calcule les montants, la remise négative et la catégorie', () => {
    const lines = toInvoiceLines([
      line({ quantity: '1.5', unitPrice: 15_000n }),
      line({ lineType: 'part', description: 'Plaquettes', sku: 'P-1', quantity: '2', unitPrice: 18_500n, origin: 'part' }),
      line({ lineType: 'discount', description: 'Geste commercial', unitPrice: 2_500n, origin: 'extra' }),
    ]);
    expect(lines.map((l) => l.lineTotal)).toEqual([22_500n, 37_000n, -2_500n]);
    expect(lines.map((l) => l.revenueCategory)).toEqual(['services', 'parts', 'services']);
    expect(lines[2]!.unitPrice).toBe(-2_500n);
    expect(invoiceTotals(lines)).toEqual({ subtotal: 59_500n, discountTotal: 2_500n, grandTotal: 57_000n });
  });

  it('accepte la virgule décimale', () => {
    expect(toInvoiceLines([line({ quantity: '0,5', unitPrice: 9_999n })])[0]).toMatchObject({ quantity: '0.5', lineTotal: 5_000n });
  });

  it('contrôle les lignes ajoutées à la main', () => {
    expect(checkExtraLine(line({ origin: 'extra' }))).toBeNull();
    expect(checkExtraLine(line({ lineType: 'part' }))).toBe('Type de ligne invalide');
    expect(checkExtraLine(line({ description: ' ' }))).toBe('Désignation obligatoire');
    expect(checkExtraLine(line({ quantity: '0' }))).toBe('Quantité invalide');
    expect(checkExtraLine(line({ unitPrice: 0n }))).toBe('Prix invalide');
  });
});
