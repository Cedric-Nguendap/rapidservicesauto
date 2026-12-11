import { describe, expect, it } from 'vitest';
import { UUID_PATTERN, uuidv7 } from './index';

describe('uuidv7', () => {
  it('produit un UUID version 7 valide', () => {
    const id = uuidv7();
    expect(id).toMatch(UUID_PATTERN);
    expect(id[14]).toBe('7');
  });

  it('est ordonné dans le temps', () => {
    const earlier = uuidv7(Date.UTC(2026, 0, 1));
    const later = uuidv7(Date.UTC(2026, 0, 2));
    expect(earlier < later).toBe(true);
  });

  it('encode l’horodatage dans les 48 premiers bits', () => {
    const timestamp = Date.UTC(2026, 11, 1, 10, 0, 0);
    const hex = uuidv7(timestamp).replace(/-/g, '').slice(0, 12);
    expect(parseInt(hex, 16)).toBe(timestamp);
  });
});
