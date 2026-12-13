import { describe, expect, it } from 'vitest';
import { canMoveReturn, checkReturnLines, returnable } from './returns';

const items = [{ id: 'a', quantity: 4, qtyReturned: 1, pending: 1 }, { id: 'b', quantity: 1, qtyReturned: 0, pending: 0 }];

describe('retours', () => {
  it('calcule la quantité encore retournable', () => {
    expect(returnable(items[0]!)).toBe(2);
    expect(returnable({ id: 'x', quantity: 1, qtyReturned: 1, pending: 1 })).toBe(0);
  });

  it('contrôle les lignes demandées', () => {
    expect(checkReturnLines(items, [{ orderItemId: 'a', quantity: 2 }, { orderItemId: 'b', quantity: 0 }])).toBeNull();
    expect(checkReturnLines(items, [{ orderItemId: 'a', quantity: 3 }])).toBe('Au plus 2 pour cet article.');
    expect(checkReturnLines(items, [{ orderItemId: 'b', quantity: 0 }])).toBe('Choisissez au moins un article à retourner.');
    expect(checkReturnLines(items, [{ orderItemId: 'z', quantity: 1 }])).toBe('Article absent de la commande.');
  });

  it('suit le cycle demandé → accepté → reçu → remboursé ou clôturé', () => {
    expect(canMoveReturn('requested', 'approved')).toBe(true);
    expect(canMoveReturn('requested', 'received')).toBe(false);
    expect(canMoveReturn('received', 'refunded')).toBe(true);
    expect(canMoveReturn('refunded', 'closed')).toBe(false);
  });
});
