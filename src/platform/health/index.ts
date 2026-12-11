import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { getDb, type Executor } from '@/platform/db/client';
import { logger } from '@/platform/logger';
import { systemHeartbeats } from './schema';

export const WORKER_HEARTBEAT = 'worker';
/** Au-delà de ce délai sans battement, le worker est considéré comme arrêté. */
export const WORKER_STALE_AFTER_MS = 3 * 60_000;

export type ComponentStatus = 'ok' | 'down' | 'unknown';

export interface SystemHealth {
  status: 'ok' | 'degraded' | 'down';
  database: ComponentStatus;
  worker: ComponentStatus;
  workerLastSeenAt: string | null;
  checkedAt: string;
}

export async function recordHeartbeat(
  name: string,
  executor: Executor = getDb(),
  now: Date = new Date(),
): Promise<void> {
  await executor
    .insert(systemHeartbeats)
    .values({ name, lastSeenAt: now })
    .onConflictDoUpdate({ target: systemHeartbeats.name, set: { lastSeenAt: now } });
}

export function evaluateHealth(input: {
  databaseOk: boolean;
  workerLastSeenAt: Date | null;
  now: Date;
}): SystemHealth {
  const database: ComponentStatus = input.databaseOk ? 'ok' : 'down';
  let worker: ComponentStatus = 'unknown';
  if (input.databaseOk) {
    worker =
      input.workerLastSeenAt &&
      input.now.getTime() - input.workerLastSeenAt.getTime() <= WORKER_STALE_AFTER_MS
        ? 'ok'
        : 'down';
  }
  return {
    status: database === 'down' ? 'down' : worker === 'ok' ? 'ok' : 'degraded',
    database,
    worker,
    workerLastSeenAt: input.workerLastSeenAt?.toISOString() ?? null,
    checkedAt: input.now.toISOString(),
  };
}

export async function getSystemHealth(now: Date = new Date()): Promise<SystemHealth> {
  try {
    const db = getDb();
    await db.execute(sql`select 1`);
    const [row] = await db
      .select({ lastSeenAt: systemHeartbeats.lastSeenAt })
      .from(systemHeartbeats)
      .where(eq(systemHeartbeats.name, WORKER_HEARTBEAT));
    return evaluateHealth({ databaseOk: true, workerLastSeenAt: row?.lastSeenAt ?? null, now });
  } catch (error) {
    logger.error('Contrôle de santé : base de données indisponible', { error });
    return evaluateHealth({ databaseOk: false, workerLastSeenAt: null, now });
  }
}
