import { describe, expect, it } from 'vitest';
import { applyListing, toPrefixQuery, type ListingFilters, type ListingRow } from './facets';

const row = (id: string, over: Partial<ListingRow>): ListingRow => ({
  id, brand: null, brandName: null, condition: 'new', axle: null, bucket: 'stock', compat: null, price: 1000, rank: 0, createdAt: 0, ...over,
});
const none: ListingFilters = { verifiedOnly: false, availability: [], conditions: [], brands: [], axles: [], minPrice: null, maxPrice: null };
const rows = [
  row('a', { brand: 'x', brandName: 'X', price: 5000, compat: 'verified', axle: 'front' }),
  row('b', { brand: 'y', brandName: 'Y', price: 2000, compat: 'unverified', bucket: 'order', condition: 'used' }),
  row('c', { brand: 'x', brandName: 'X', price: 9000, compat: 'verified', bucket: 'out', axle: 'rear' }),
];

describe('filtres du catalogue', () => {
  it('combine les filtres et trie par prix', () => {
    const { results } = applyListing(rows, { ...none, brands: ['x'], maxPrice: 8000 }, 'prix-asc');
    expect(results.map((r) => r.id)).toEqual(['a']);
    expect(applyListing(rows, none, 'prix-desc').results.map((r) => r.id)).toEqual(['c', 'a', 'b']);
  });

  it('compte chaque facette sans son propre filtre', () => {
    const { facets, results } = applyListing(rows, { ...none, brands: ['x'], verifiedOnly: true }, 'pertinence');
    expect(results).toHaveLength(2);
    expect(facets.brands).toEqual([{ slug: 'x', name: 'X', count: 2 }]);
    expect(facets.compat.get('verified')).toBe(2);
    expect(applyListing(rows, { ...none, verifiedOnly: true }, 'pertinence').facets.compat.get('unverified')).toBe(1);
    expect(facets.availability.get('out')).toBe(1);
    expect(facets.priceRange).toEqual({ min: 2000, max: 9000 });
  });

  it('privilégie la pertinence puis le stock', () => {
    const ranked = [row('p', { rank: 0.1, bucket: 'out' }), row('q', { rank: 0.1 }), row('r', { rank: 0.5, bucket: 'order' })];
    expect(applyListing(ranked, none, 'pertinence').results.map((r) => r.id)).toEqual(['r', 'q', 'p']);
  });

  it('construit une requête par préfixes sans caractère dangereux', () => {
    expect(toPrefixQuery('Plaquettes  AV’ & !')).toBe('plaquettes:* & av:*');
    expect(toPrefixQuery('!!')).toBeNull();
  });
});
