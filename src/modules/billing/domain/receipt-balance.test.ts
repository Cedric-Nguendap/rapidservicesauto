import { describe, expect, it } from 'vitest';
import { receiptBalance } from './documents';

describe('situation d’un reçu', () => {
  it('donne le reste après le paiement, jamais négatif', () => {
    expect(receiptBalance(20_000n, 0n, 5_000n)).toEqual({ total: '20000', paidBefore: '0', remaining: '15000' });
    expect(receiptBalance(20_000n, 5_000n, 15_000n)).toEqual({ total: '20000', paidBefore: '5000', remaining: '0' });
    expect(receiptBalance(20_000n, 18_000n, 5_000n).remaining).toBe('0');
  });
});
