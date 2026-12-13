import { describe, expect, it } from 'vitest';
import { confirmWording } from './dialog';

describe('fenêtre de confirmation', () => {
  it('tire le bouton et le ton de la question', () => {
    expect(confirmWording('Supprimer cette adresse ?')).toEqual({ title: 'Supprimer cette adresse ?', body: null, action: 'Oui, supprimer', tone: 'danger' });
    expect(confirmWording('Annuler la commande ? Le stock sera libéré et le client prévenu.'))
      .toEqual({ title: 'Annuler la commande ?', body: 'Le stock sera libéré et le client prévenu.', action: 'Oui, annuler', tone: 'danger' });
    expect(confirmWording('Émettre la facture ? Elle ne pourra plus être modifiée.')).toMatchObject({ action: 'Oui, émettre', tone: 'default' });
    expect(confirmWording('Le client sera prévenu. Continuer ?')).toMatchObject({ action: 'Oui, continuer', tone: 'default' });
  });
});
