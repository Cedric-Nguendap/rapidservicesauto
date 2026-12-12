import { describe, expect, it } from 'vitest';
import { allowedPaymentMethods, customerCanCancel, includedTax, orderSteps, transitionError } from './order-status';

describe('machine à états de la commande', () => {
  const pickup = { method: 'pickup' as const, paymentStatus: 'unpaid' as const };
  it('autorise le parcours retrait et refuse les sauts', () => {
    expect(transitionError('confirmed', 'preparing', pickup)).toBeNull();
    expect(transitionError('preparing', 'ready_for_pickup', pickup)).toBeNull();
    expect(transitionError('confirmed', 'completed', pickup)).toMatch(/impossible/);
    expect(transitionError('preparing', 'shipped', pickup)).toMatch(/retirer/);
  });

  it('exige le paiement pour remettre et le refuse pour annuler', () => {
    expect(transitionError('ready_for_pickup', 'completed', pickup)).toMatch(/payée/);
    expect(transitionError('ready_for_pickup', 'completed', { ...pickup, paymentStatus: 'paid' })).toBeNull();
    expect(transitionError('preparing', 'cancelled', { ...pickup, paymentStatus: 'paid' })).toMatch(/remboursez/);
    expect(transitionError('completed', 'cancelled', pickup)).toMatch(/impossible/);
    expect(transitionError('preparing', 'cancelled', { ...pickup, paymentStatus: 'refunded' })).toBeNull();
  });

  it('remet en préparation une livraison échouée', () => {
    expect(transitionError('shipped', 'preparing', { method: 'delivery', paymentStatus: 'unpaid' })).toBeNull();
  });

  it('limite l’annulation par le client et adapte les étapes', () => {
    expect(customerCanCancel('confirmed', 'unpaid')).toBe(true);
    expect(customerCanCancel('preparing', 'unpaid')).toBe(false);
    expect(orderSteps('delivery').map((s) => s.label)).toEqual(['Confirmée', 'En préparation', 'En livraison', 'Livrée']);
  });

  it('propose les moyens de paiement compatibles', () => {
    const all = { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: true };
    expect(allowedPaymentMethods('pickup', all, false)).toEqual(['cash_counter']);
    expect(allowedPaymentMethods('delivery', all, true)).toEqual(['mobile_money_online', 'cash_on_delivery']);
  });

  it('calcule la taxe comprise', () => {
    expect(includedTax(11_800n, 1800)).toBe(1800n);
    expect(includedTax(10_000n, null)).toBe(0n);
  });
});
