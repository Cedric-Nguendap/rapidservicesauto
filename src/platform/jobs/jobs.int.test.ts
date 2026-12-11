import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/platform/db/client';
import { enqueue } from './index';

async function countJobs(name: string): Promise<number> {
  const result = await getDb().execute<{ count: string }>(
    sql`select count(*)::text as count from pgboss.job where name = ${name}`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

describe('tâches asynchrones (base réelle)', () => {
  it('ajoute une tâche à la file', async () => {
    const before = await countJobs('system.heartbeat');
    const id = await enqueue('system.heartbeat', {});
    expect(id).toBeTruthy();
    expect(await countJobs('system.heartbeat')).toBe(before + 1);
  });

  it('n’existe que si la transaction métier est validée', async () => {
    const before = await countJobs('system.heartbeat');

    await expect(
      getDb().transaction(async (tx) => {
        await enqueue('system.heartbeat', {}, { tx });
        throw new Error('annulation de l’opération');
      }),
    ).rejects.toThrow('annulation');
    expect(await countJobs('system.heartbeat')).toBe(before);

    await getDb().transaction(async (tx) => {
      await enqueue('system.heartbeat', {}, { tx });
    });
    expect(await countJobs('system.heartbeat')).toBe(before + 1);
  });

  it('refuse des données non conformes au contrat de la tâche', async () => {
    await expect(enqueue('system.heartbeat', { inattendu: true } as never)).rejects.toThrow(/Données invalides/);
  });
});
