import { describe, expect, it } from 'vitest';
import { approvalGate, canMove, formatMinutes, mechanicCanMove, minutesBetween, nextPhases } from './interventions';

describe('phases d’intervention', () => {
  it('suit le cycle de l’atelier et ferme les phases finales', () => {
    expect(canMove('intake', 'diagnosis')).toBe(true);
    expect(canMove('in_progress', 'done')).toBe(true);
    expect(canMove('ready', 'released')).toBe(true);
    expect(canMove('intake', 'released')).toBe(false);
    expect(canMove('done', 'cancelled')).toBe(false);
    expect(nextPhases('released')).toEqual([]);
    expect(nextPhases('cancelled')).toEqual([]);
  });

  it('le mécanicien avance son travail mais ne restitue ni n’annule', () => {
    expect(mechanicCanMove('intake', 'diagnosis')).toBe(true);
    expect(mechanicCanMove('in_progress', 'done')).toBe(true);
    expect(mechanicCanMove('done', 'ready')).toBe(false);
    expect(mechanicCanMove('ready', 'released')).toBe(false);
    expect(mechanicCanMove('in_progress', 'cancelled')).toBe(false);
    expect(mechanicCanMove('awaiting_approval', 'in_progress')).toBe(false);
  });

  it('exige un devis accepté pour sortir de l’attente d’accord, sauf dérogation motivée', () => {
    expect(approvalGate('awaiting_approval', 'in_progress', 'sent', null)).toMatch(/pas accepté/);
    expect(approvalGate('awaiting_approval', 'in_progress', 'accepted', null)).toBeNull();
    expect(approvalGate('awaiting_approval', 'in_progress', null, 'Accord verbal du client')).toBeNull();
    expect(approvalGate('awaiting_approval', 'cancelled', 'rejected', null)).toBeNull();
    expect(approvalGate('diagnosis', 'in_progress', null, null)).toBeNull();
  });

  it('compte le temps passé à la minute', () => {
    const start = new Date('2027-01-04T08:00:00Z');
    expect(minutesBetween(start, new Date('2027-01-04T08:00:20Z'))).toBe(1);
    expect(minutesBetween(start, new Date('2027-01-04T09:05:01Z'))).toBe(66);
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(65)).toBe('1 h 05');
    expect(formatMinutes(120)).toBe('2 h');
  });
});
