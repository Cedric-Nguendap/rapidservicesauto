/**
 * Processus worker (conteneur `worker`) : traite les tâches pg-boss et exécute la planification.
 * Arrêt propre sur SIGTERM/SIGINT : les tâches en cours se terminent avant la sortie.
 */
import { getEnv } from '@/platform/config/env';
import { closeDb } from '@/platform/db/client';
import { recordHeartbeat, WORKER_HEARTBEAT } from '@/platform/health';
import { createBoss, ensureQueues } from '@/platform/jobs/boss';
import { jobDefinitions, jobNames, type JobName } from '@/platform/jobs/definitions';
import { createLogger } from '@/platform/logger';
import { handlers, type JobHandler } from './handlers';

const log = createLogger({ service: 'worker' });

async function main() {
  const env = getEnv(); // Refuse de démarrer si la configuration est invalide (ex. fake en production).
  const boss = createBoss(env.DATABASE_URL, 'worker');
  await boss.start();
  await ensureQueues(boss);

  for (const name of jobNames) {
    const definition = jobDefinitions[name];
    const handler = handlers[name] as JobHandler<JobName>;

    await boss.work<object>(name, async (jobs) => {
      for (const job of jobs) {
        const payload = definition.payload.parse(job.data);
        const jobLog = log.child({ job: name, jobId: job.id });
        jobLog.debug('Tâche démarrée');
        try {
          await handler(payload as never, { jobId: job.id });
          jobLog.debug('Tâche terminée');
        } catch (error) {
          jobLog.error('Tâche en échec (sera réessayée selon sa politique)', { error });
          throw error;
        }
      }
    });

    if ('cron' in definition && definition.cron) {
      await boss.schedule(name, definition.cron, {}, { tz: process.env.TZ ?? 'Africa/Libreville' });
    }
  }

  await recordHeartbeat(WORKER_HEARTBEAT);
  log.info('Worker démarré', { queues: jobNames });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('Arrêt du worker demandé', { signal });
    try {
      await boss.stop({ graceful: true, timeout: 45_000 });
      await closeDb();
      log.info('Worker arrêté proprement');
      process.exit(0);
    } catch (error) {
      log.error('Erreur pendant l’arrêt du worker', { error });
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  log.error('Le worker n’a pas pu démarrer', { error });
  process.exit(1);
});
