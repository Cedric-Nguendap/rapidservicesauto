import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import type { Actor } from '@/platform/rbac';
import { subscribeAlerts } from './hub';
import { countUnreadAlerts, listAlerts, markAlertsRead, raiseAlert } from './index';

const staff = (permissions: string[]): Actor => ({ type: 'user', userId: uuidv7(), name: 'Équipe', isStaff: true, permissions: new Set(permissions) });
const seller = staff(['orders.read']);
const mechanic = staff(['garage.read']);

let unsubscribe: (() => void) | undefined;
afterAll(() => unsubscribe?.());

describe('alertes du personnel', () => {
  it('diffuse l’alerte à la validation seulement, et chacun ne voit que ce que son rôle permet', async () => {
    const received: string[] = [];
    unsubscribe = await subscribeAlerts((row) => received.push(row.title));
    const tag = uuidv7();

    // Transaction annulée : aucune alerte, aucune diffusion.
    await expect(getDb().transaction(async (tx) => {
      await raiseAlert(tx, { kind: 'order', title: `Annulée ${tag}`, url: '/admin/commandes', permission: 'orders.read' });
      throw new Error('annulation');
    })).rejects.toThrow('annulation');

    await getDb().transaction((tx) => raiseAlert(tx, { kind: 'order', title: `Commande ${tag}`, body: 'Client', url: '/admin/commandes', permission: 'orders.read' }));
    await expect.poll(() => received.includes(`Commande ${tag}`), { timeout: 5000 }).toBe(true);
    expect(received).not.toContain(`Annulée ${tag}`);

    const forSeller = await listAlerts(seller, { limit: 50 });
    expect(forSeller.map((a) => a.title)).toContain(`Commande ${tag}`);
    expect((await listAlerts(mechanic, { limit: 50 })).map((a) => a.title)).not.toContain(`Commande ${tag}`);
    expect(await listAlerts({ ...seller, isStaff: false })).toEqual([]);
  });

  it('compte les non lues par personne et ne revient jamais en arrière', async () => {
    // Permission qu'aucune autre alerte n'utilise : les autres tests ne faussent pas le décompte.
    const reader = staff(['purchasing.read']);
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      await getDb().transaction((tx) => raiseAlert(tx, { kind: 'quote', title: `Devis ${n}`, url: '/admin/devis', permission: 'purchasing.read' }));
      ids.push((await listAlerts(reader, { limit: 1 }))[0]!.id);
    }
    const before = await countUnreadAlerts(reader);
    expect(before).toBeGreaterThanOrEqual(3);

    await markAlertsRead(reader, ids[2]!);
    expect(await countUnreadAlerts(reader)).toBe(0);
    await markAlertsRead(reader, ids[0]!); // Plus ancien : ignoré.
    expect(await countUnreadAlerts(reader)).toBe(0);

    await getDb().transaction((tx) => raiseAlert(tx, { kind: 'quote', title: 'Devis 4', url: '/admin/devis', permission: 'purchasing.read' }));
    expect(await countUnreadAlerts(reader)).toBe(1);
    expect((await listAlerts(reader, { after: ids[2]! })).map((a) => a.title)).toEqual(['Devis 4']);
    await getDb().execute(sql`delete from staff_alert_reads where user_id = ${reader.userId}`);
  });
});
