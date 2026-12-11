import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/platform/db/client';
import { recordAudit } from './index';
import { auditLogs } from './schema';

describe('journal d’audit (base réelle)', () => {
  it('enregistre une entrée en masquant les champs sensibles', async () => {
    const db = getDb();
    await recordAudit(db, {
      actor: { type: 'system' },
      action: 'test.recorded',
      entityType: 'test',
      entityId: 'audit-1',
      before: { status: 'draft' },
      after: { status: 'paid', apiToken: 'ne-doit-pas-apparaitre' },
      context: { ip: '192.0.2.10', requestId: 'req-1' },
    });

    const [row] = await db.select().from(auditLogs).where(eq(auditLogs.entityId, 'audit-1'));
    expect(row?.action).toBe('test.recorded');
    expect(row?.ip).toBe('192.0.2.10');
    expect(row?.changes).toEqual({
      before: { status: 'draft' },
      after: { status: 'paid', apiToken: '[masqué]' },
    });
  });

  it('refuse toute modification ou suppression (ajout seul)', async () => {
    const db = getDb();
    await recordAudit(db, {
      actor: { type: 'system' },
      action: 'test.immutable',
      entityType: 'test',
      entityId: 'audit-2',
    });

    await expect(
      db.update(auditLogs).set({ action: 'falsifié' }).where(eq(auditLogs.entityId, 'audit-2')),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/ajout seul/) } });
    await expect(db.delete(auditLogs).where(eq(auditLogs.entityId, 'audit-2'))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/ajout seul/) } });
    await expect(db.execute(sql`truncate table audit_logs`)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/ajout seul/) } });
  });

  it('disparaît avec la transaction de l’opération auditée en cas d’échec', async () => {
    const db = getDb();
    await expect(
      db.transaction(async (tx) => {
        await recordAudit(tx, {
          actor: { type: 'system' },
          action: 'test.rolled_back',
          entityType: 'test',
          entityId: 'audit-3',
        });
        throw new Error('échec de l’opération');
      }),
    ).rejects.toThrow('échec');

    const rows = await db.select().from(auditLogs).where(eq(auditLogs.entityId, 'audit-3'));
    expect(rows).toHaveLength(0);
  });
});
