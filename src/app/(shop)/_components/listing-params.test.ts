import { describe, expect, it } from 'vitest';
import { listingHref, parseListing } from './listing-params';

describe('paramètres du catalogue', () => {
  it('traduit les paramètres d’URL et ignore les valeurs inconnues', () => {
    const p = parseListing({ dispo: ['en-stock', 'nimporte'], etat: 'neuf', min: '5 000', tri: 'prix-asc', page: '-3', verifie: '1' });
    expect(p.filters).toMatchObject({ availability: ['stock'], conditions: ['new'], minPrice: 5000, maxPrice: null, verifiedOnly: true });
    expect(p.sort).toBe('prix-asc');
    expect(p.page).toBe(1);
    expect(parseListing({ tri: 'x' }).sort).toBe('pertinence');
  });

  it('modifie un paramètre et revient en page 1', () => {
    expect(listingHref('/boutique', { q: 'disque', page: '3', etat: ['neuf', 'occasion'] }, { etat: ['occasion'] })).toBe('/boutique?q=disque&etat=occasion');
    expect(listingHref('/boutique', { page: '2' }, {})).toBe('/boutique');
  });
});
