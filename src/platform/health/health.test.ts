import { describe, expect, it } from 'vitest';
import { evaluateHealth, WORKER_STALE_AFTER_MS } from './index';

const now = new Date('2026-12-01T10:00:00Z');

describe('evaluateHealth', () => {
  it('est ok quand la base répond et que le worker a battu récemment', () => {
    const health = evaluateHealth({ databaseOk: true, workerLastSeenAt: new Date(now.getTime() - 30_000), now });
    expect(health).toMatchObject({ status: 'ok', database: 'ok', worker: 'ok' });
  });

  it('est dégradé quand le worker ne bat plus', () => {
    const stale = new Date(now.getTime() - WORKER_STALE_AFTER_MS - 1);
    expect(evaluateHealth({ databaseOk: true, workerLastSeenAt: stale, now }).status).toBe('degraded');
    expect(evaluateHealth({ databaseOk: true, workerLastSeenAt: null, now }).worker).toBe('down');
  });

  it('est hors service quand la base ne répond pas', () => {
    expect(evaluateHealth({ databaseOk: false, workerLastSeenAt: null, now })).toMatchObject({
      status: 'down',
      database: 'down',
      worker: 'unknown',
    });
  });
});
