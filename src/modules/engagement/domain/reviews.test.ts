import { describe, expect, it } from 'vitest';
import { checkReview, publicName, ratingSummary } from './reviews';

describe('avis clients', () => {
  it('contrôle la note et le texte', () => {
    expect(checkReview({ rating: 5, body: 'Pièce conforme, livrée vite.' })).toBeNull();
    expect(checkReview({ rating: 0, body: 'Pièce conforme, livrée vite.' })).toMatch(/note/);
    expect(checkReview({ rating: 4.5, body: 'Pièce conforme, livrée vite.' })).toMatch(/note/);
    expect(checkReview({ rating: 3, body: '  court  ' })).toMatch(/au moins/);
    expect(checkReview({ rating: 3, body: 'x'.repeat(2001) })).toMatch(/dépasser/);
    expect(checkReview({ rating: 3, title: 't'.repeat(121), body: 'Pièce conforme, livrée vite.' })).toMatch(/titre/);
  });

  it('n’affiche que le prénom et l’initiale du nom', () => {
    expect(publicName('Marie Ndong Koumba', false)).toBe('Marie K.');
    expect(publicName('Paul', false)).toBe('Paul');
    expect(publicName('  ', false)).toBe('Client');
    expect(publicName('Marie Ndong', true)).toBe('Client');
  });

  it('calcule la moyenne et la répartition', () => {
    expect(ratingSummary([])).toEqual({ count: 0, average: null, distribution: [5, 4, 3, 2, 1].map((rating) => ({ rating, count: 0 })) });
    const summary = ratingSummary([5, 4, 4, 1]);
    expect(summary.count).toBe(4);
    expect(summary.average).toBe(3.5);
    expect(summary.distribution).toEqual([{ rating: 5, count: 1 }, { rating: 4, count: 2 }, { rating: 3, count: 0 }, { rating: 2, count: 0 }, { rating: 1, count: 1 }]);
  });
});
