import { describe, expect, it } from 'vitest';
import { priceBasis, taxBreakdown, taxedTotal, vatOn, vatRateLabel, vatWithin, withVat } from './tax';

describe('TVA', () => {
  it('ajoute la TVA à un montant hors taxes', () => {
    expect(vatOn(25_000n, 1800)).toBe(4_500n);
    expect(withVat(25_000n, 1800)).toBe(29_500n);
  });

  it('n’ajoute rien quand la TVA est désactivée', () => {
    expect(vatOn(25_000n, null)).toBe(0n);
    expect(withVat(25_000n, 0)).toBe(25_000n);
  });

  it('arrondit au plus proche, demi vers le haut, symétrique pour les négatifs', () => {
    expect(vatOn(1_025n, 1800)).toBe(185n); // 184,5 → 185
    expect(vatOn(-1_025n, 1800)).toBe(-185n);
    expect(vatOn(1_002n, 1800)).toBe(180n); // 180,36 → 180
  });

  it('extrait la taxe d’un montant TTC (documents antérieurs)', () => {
    expect(vatWithin(35_000n, 1800)).toBe(5_339n);
    expect(vatWithin(35_000n, null)).toBe(0n);
  });

  it('calcule les totaux d’un document dans les deux modes', () => {
    expect(taxedTotal(100_000n, 1800)).toEqual({ net: 100_000n, tax: 18_000n, total: 118_000n });
    expect(taxedTotal(118_000n, 1800, true)).toEqual({ net: 100_000n, tax: 18_000n, total: 118_000n });
    expect(taxedTotal(100_000n, null)).toEqual({ net: 100_000n, tax: 0n, total: 100_000n });
  });

  it('libelle le taux', () => {
    expect(vatRateLabel(1800)).toBe('18 %');
    expect(vatRateLabel(550)).toBe('5,5 %');
  });
});

describe('affichage des totaux', () => {
  const doc = { grandTotal: 118_000n, taxTotal: 18_000n, taxRateBps: 1800, pricesIncludeTax: false };
  it('détaille HT, TVA et TTC quand la TVA s’ajoute', () => {
    expect(taxBreakdown(doc)).toEqual({ before: [['Total HT', 100_000n], ['TVA 18 %', 18_000n]], totalLabel: 'Total TTC', after: [] });
    expect(priceBasis(doc)).toBe(' HT');
  });
  it('garde la taxe incluse d’un document antérieur', () => {
    expect(taxBreakdown({ ...doc, pricesIncludeTax: true })).toEqual({ before: [], totalLabel: 'Total TTC', after: [['Dont taxe incluse (18 %)', 18_000n]] });
    expect(priceBasis({ ...doc, pricesIncludeTax: true })).toBe(' TTC');
  });
  it('affiche un total simple sans TVA', () => {
    expect(taxBreakdown({ ...doc, taxRateBps: null, taxTotal: 0n })).toEqual({ before: [], totalLabel: 'Total', after: [] });
    expect(priceBasis({ ...doc, taxRateBps: null })).toBe('');
  });
});
