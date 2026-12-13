import { describe, expect, it } from 'vitest';
import { checkMaintenance, reminderTask, reminderWindow } from './maintenance';

describe('entretiens à prévoir', () => {
  it('contrôle la saisie', () => {
    const today = '2026-12-13';
    expect(checkMaintenance({ task: 'Vidange', dueDate: '2027-06-01', dueMileage: 15_000 }, today)).toBeNull();
    expect(checkMaintenance({ task: ' ', dueDate: '2027-06-01' }, today)).toMatch(/entretien/);
    expect(checkMaintenance({ task: 'Vidange', dueDate: '2026-12-13' }, today)).toMatch(/futur/);
    expect(checkMaintenance({ task: 'Vidange', dueDate: '2027-02-30' }, today)).toMatch(/invalide/);
    expect(checkMaintenance({ task: 'Vidange', dueDate: '01/06/2027' }, today)).toMatch(/invalide/);
    expect(checkMaintenance({ task: 'Vidange', dueDate: '2033-01-01' }, today)).toMatch(/lointaine/);
    expect(checkMaintenance({ task: 'Vidange', dueDate: '2027-06-01', dueMileage: -5 }, today)).toMatch(/Kilométrage/);
  });

  it('calcule la fenêtre d’envoi', () => {
    expect(reminderWindow('2026-12-13', 7)).toEqual({ from: '2026-11-13', to: '2026-12-20' });
  });

  it('formule la tâche pour le client', () => {
    expect(reminderTask('Vidange', null)).toBe('Vidange');
    expect(reminderTask('Vidange', 15_000)).toBe('Vidange (ou à 15 000 km)');
  });
});
