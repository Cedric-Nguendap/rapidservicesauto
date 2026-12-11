import { describe, expect, it } from 'vitest';
import { discountPercent, normalizeReference } from './rules';

describe('règles du catalogue', () => {
  it('ignore espaces et tirets dans les références OEM', () => {
    expect(normalizeReference(' 43512-0K.060 ')).toBe('435120K060');
  });
  it('arrondit la remise affichée', () => {
    expect(discountPercent(45_000n, 38_250n)).toBe(15);
    expect(discountPercent(45_000n, 45_000n)).toBe(0);
    expect(discountPercent(0n, 0n)).toBe(0);
  });
});
