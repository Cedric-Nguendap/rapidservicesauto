import { describe, expect, it } from 'vitest';
import { canTransition, customerCanCancel } from './appointments';

describe('rendez-vous', () => {
  it('suit le cycle demandé → confirmé → arrivé → terminé', () => {
    expect(canTransition('requested', 'confirmed')).toBe(true);
    expect(canTransition('confirmed', 'checked_in')).toBe(true);
    expect(canTransition('checked_in', 'completed')).toBe(true);
    expect(canTransition('requested', 'completed')).toBe(false);
    expect(canTransition('cancelled', 'confirmed')).toBe(false);
    expect(canTransition('checked_in', 'cancelled')).toBe(false);
  });

  it('annulation par le client dans le délai prévu', () => {
    const startsAt = new Date('2027-01-04T08:00:00Z');
    expect(customerCanCancel({ status: 'confirmed', startsAt }, 24, new Date('2027-01-03T07:00:00Z'))).toBe(true);
    expect(customerCanCancel({ status: 'confirmed', startsAt }, 24, new Date('2027-01-03T09:00:00Z'))).toBe(false);
    expect(customerCanCancel({ status: 'requested', startsAt }, null, new Date('2027-01-04T07:59:00Z'))).toBe(true);
    expect(customerCanCancel({ status: 'checked_in', startsAt }, null, new Date('2027-01-01T00:00:00Z'))).toBe(false);
  });
});
