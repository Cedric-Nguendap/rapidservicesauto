import { describe, expect, it } from 'vitest';
import { creditRefusal, DEFAULT_PAYMENT_TERMS_DAYS, paymentTerms } from './credit';
import { transitionError } from './order-status';

const fmt = (v: bigint) => `${v} F`;

describe('vente à crédit', () => {
  it('refuse un client non autorisé', () => {
    expect(creditRefusal(null, 0n, 1n, fmt)).toMatch(/pas autorisé/);
    expect(creditRefusal({ allowed: false, limit: null, termsDays: null }, 0n, 1n, fmt)).toMatch(/pas autorisé/);
  });

  it('respecte le plafond, encours compris', () => {
    const terms = { allowed: true, limit: 100_000n, termsDays: 15 };
    expect(creditRefusal(terms, 60_000n, 40_000n, fmt)).toBeNull();
    expect(creditRefusal(terms, 60_000n, 40_001n, fmt)).toBe('Plafond de crédit dépassé : encours 60000 F sur 100000 F (disponible : 40000 F).');
    expect(creditRefusal(terms, 120_000n, 1n, fmt)).toMatch(/disponible : 0 F/);
    expect(creditRefusal({ ...terms, limit: null }, 10_000_000n, 5_000_000n, fmt)).toBeNull();
  });

  it('délai de paiement : celui du client, sinon le délai par défaut', () => {
    expect(paymentTerms({ allowed: true, limit: null, termsDays: 45 })).toBe(45);
    expect(paymentTerms({ allowed: true, limit: null, termsDays: null })).toBe(DEFAULT_PAYMENT_TERMS_DAYS);
  });

  it('une commande à crédit peut être remise sans paiement, pas les autres', () => {
    expect(transitionError('ready_for_pickup', 'completed', { method: 'pickup', paymentStatus: 'unpaid', paymentMethod: 'on_account' })).toBeNull();
    expect(transitionError('ready_for_pickup', 'completed', { method: 'pickup', paymentStatus: 'unpaid', paymentMethod: 'cash_counter' })).toMatch(/payée/);
  });
});
