import 'server-only';
import { sql } from 'drizzle-orm';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import { getEnv } from '@/platform/config/env';
import type { Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { createBoss } from './boss';
import { jobDefinitions, type JobName, type JobPayload } from './definitions';

export { jobDefinitions, type JobName, type JobPayload } from './definitions';

export interface EnqueueOptions {
  /**
   * Transaction en cours : la tâche n'existera que si la transaction est validée.
   * À utiliser systématiquement quand la tâche découle d'une écriture métier
   * (ex. « commande payée » → notification), pour ne jamais notifier un événement annulé.
   */
  tx?: Transaction;
  /** Empêche les doublons : une seule tâche active avec cette clé. */
  singletonKey?: string;
  startAfter?: Date | number;
}

const globalState = globalThis as unknown as { __rsaBoss?: Promise<PgBoss> };

function producer(): Promise<PgBoss> {
  globalState.__rsaBoss ??= (async () => {
    const boss = createBoss(getEnv().DATABASE_URL, 'producer');
    await boss.start();
    return boss;
  })().catch((error: unknown) => {
    globalState.__rsaBoss = undefined;
    throw error;
  });
  return globalState.__rsaBoss;
}

/** Ajoute une tâche à la file après validation de ses données. Renvoie l'identifiant de la tâche. */
export async function enqueue<N extends JobName>(
  name: N,
  payload: JobPayload<N>,
  options: EnqueueOptions = {},
): Promise<string | null> {
  const parsed = jobDefinitions[name].payload.safeParse(payload);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', `Données invalides pour la tâche ${name}`, {
      issues: parsed.error.issues.map((issue) => issue.message),
    });
  }
  const boss = await producer();
  return boss.send(name, parsed.data as object, {
    db: options.tx ? fromDrizzle(options.tx, sql) : undefined,
    singletonKey: options.singletonKey,
    startAfter: options.startAfter,
  });
}

export async function stopProducer(): Promise<void> {
  const current = globalState.__rsaBoss;
  globalState.__rsaBoss = undefined;
  if (current) await (await current).stop({ graceful: false });
}
