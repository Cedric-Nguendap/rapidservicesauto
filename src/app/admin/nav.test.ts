import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, CREATE_LINKS, isAvailable } from './nav';

const pageFile = (href: string) => path.join(import.meta.dirname, '..', ...href.split('/').filter(Boolean), 'page.tsx');

describe('menu du back-office', () => {
  const items = [...ADMIN_NAV.flatMap((g) => g.items), ...CREATE_LINKS];

  it('chaque entrée visible mène à une page livrée', () => {
    const missing = items.filter(isAvailable).filter((i) => !existsSync(pageFile(i.href))).map((i) => i.href);
    expect(missing).toEqual([]);
  });

  it("une entrée « à venir » dont l'écran existe doit être réactivée", () => {
    const ready = items.filter((i) => !isAvailable(i) && existsSync(pageFile(i.href))).map((i) => i.href);
    expect(ready).toEqual([]);
  });
});
