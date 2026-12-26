import { describe, expect, it } from 'vitest';
import { interventionState, isHistoryFilter, matchesFilter, orderDue, settlement } from './customer-history';

describe('historique client', () => {
  it('donne l’état de règlement d’une intervention', () => {
    expect(interventionState({ cancelled: true, invoiceDue: 5n })).toBe('cancelled');
    expect(interventionState({ cancelled: false, invoiceDue: null })).toBe('open');
    expect(interventionState({ cancelled: false, invoiceDue: 1000n })).toBe('due');
    expect(interventionState({ cancelled: false, invoiceDue: 0n })).toBe('paid');
  });

  it('donne l’état d’une commande ou d’une facture', () => {
    expect(settlement({ cancelled: false, due: 0n })).toBe('paid');
    expect(settlement({ cancelled: false, due: 1n })).toBe('due');
    expect(settlement({ cancelled: true, due: 1n })).toBe('cancelled');
  });

  it('calcule le reste à payer d’une commande non facturée', () => {
    expect(orderDue({ paymentStatus: 'unpaid', grandTotal: 10000n, amountPaid: 0n })).toBe(10000n);
    expect(orderDue({ paymentStatus: 'pending', grandTotal: 10000n, amountPaid: 4000n })).toBe(6000n);
    expect(orderDue({ paymentStatus: 'paid', grandTotal: 10000n, amountPaid: 10000n })).toBe(0n);
    expect(orderDue({ paymentStatus: 'refunded', grandTotal: 10000n, amountPaid: 0n })).toBe(0n);
  });

  it('filtre payées et non payées (en cours comprises, annulations exclues)', () => {
    expect(matchesFilter('paid', 'payees')).toBe(true);
    expect(matchesFilter('due', 'payees')).toBe(false);
    expect(matchesFilter('due', 'impayees')).toBe(true);
    expect(matchesFilter('open', 'impayees')).toBe(true);
    expect(matchesFilter('cancelled', 'impayees')).toBe(false);
    expect(matchesFilter('cancelled', 'tout')).toBe(true);
    expect(isHistoryFilter('payees')).toBe(true);
    expect(isHistoryFilter('autre')).toBe(false);
  });
});
