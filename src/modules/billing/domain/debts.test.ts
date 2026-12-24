import { describe, expect, it } from 'vitest';
import { addDaysTo, checkCollectAmount, checkDueDate, isOverdue, MAX_PAYMENT_REMINDERS, nextReminderDay } from './debts';

const base = { due: 10_000n, issuedDay: '2027-01-01', dueDate: null, remindersSent: 0, lastReminderDay: null };

describe('impayés', () => {
  it('ajoute des jours à une date', () => {
    expect(addDaysTo('2027-01-30', 3)).toBe('2027-02-02');
    expect(addDaysTo('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('relance à l’échéance, sinon après le délai, puis à intervalle régulier', () => {
    expect(nextReminderDay(base, 7)).toBe('2027-01-08');
    expect(nextReminderDay({ ...base, dueDate: '2027-01-15' }, 7)).toBe('2027-01-15');
    expect(nextReminderDay({ ...base, remindersSent: 1, lastReminderDay: '2027-01-15' }, 7)).toBe('2027-01-22');
  });

  it('ne relance plus une facture réglée, au-delà du plafond, ou sans délai réglé', () => {
    expect(nextReminderDay({ ...base, due: 0n }, 7)).toBeNull();
    expect(nextReminderDay({ ...base, remindersSent: MAX_PAYMENT_REMINDERS, lastReminderDay: '2027-01-08' }, 7)).toBeNull();
    expect(nextReminderDay(base, null)).toBeNull();
  });

  it('signale le retard seulement après l’échéance', () => {
    expect(isOverdue(5_000n, '2027-01-10', '2027-01-11')).toBe(true);
    expect(isOverdue(5_000n, '2027-01-10', '2027-01-10')).toBe(false);
    expect(isOverdue(0n, '2027-01-10', '2027-02-01')).toBe(false);
    expect(isOverdue(5_000n, null, '2027-02-01')).toBe(false);
  });

  it('borne le montant encaissé et l’échéance', () => {
    expect(checkCollectAmount(4_000n, 10_000n)).toBeNull();
    expect(checkCollectAmount(10_000n, 10_000n)).toBeNull();
    expect(checkCollectAmount(10_001n, 10_000n)).toMatch(/dépasse/);
    expect(checkCollectAmount(0n, 10_000n)).toMatch(/au moins/);
    expect(checkCollectAmount(1n, 0n)).toMatch(/déjà réglée/);
    expect(checkDueDate('2027-01-10', '2027-01-10')).toBeNull();
    expect(checkDueDate('2027-01-09', '2027-01-10')).toMatch(/passé/);
    expect(checkDueDate('2027-13-40', '2027-01-10')).toMatch(/invalide/);
    expect(checkDueDate(null, '2027-01-10')).toBeNull();
  });
});
