import { PgBoss } from 'pg-boss';
import { createLogger } from '@/platform/logger';
import { jobDefinitions, jobNames } from './definitions';

const log = createLogger({ component: 'jobs' });

export type BossRole = 'producer' | 'worker' | 'installer';

/**
 * Crée une instance pg-boss selon son rôle :
 * - producer  : web — envoie des tâches, ne les traite pas, ne planifie pas, ne migre pas ;
 * - worker    : traite les tâches et exécute la planification ;
 * - installer : service `migrate` — installe/migre le schéma pgboss et crée les files.
 */
export function createBoss(connectionString: string, role: BossRole): PgBoss {
  const boss = new PgBoss({
    connectionString,
    application_name: `rsa-${role}`,
    max: role === 'worker' ? 5 : 2,
    migrate: role === 'installer',
    supervise: role === 'worker',
    schedule: role === 'worker',
  });
  boss.on('error', (error: unknown) => log.error('Erreur pg-boss', { role, error }));
  return boss;
}

/** Crée (ou met à jour) une file par tâche déclarée, avec sa politique de réessai. */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  for (const name of jobNames) {
    const definition = jobDefinitions[name];
    const options = {
      retryLimit: definition.retryLimit,
      retryDelay: definition.retryDelaySeconds,
      retryBackoff: definition.retryBackoff,
      expireInSeconds: definition.expireInSeconds,
    };
    if (await boss.getQueue(name)) {
      await boss.updateQueue(name, options);
    } else {
      await boss.createQueue(name, options);
    }
  }
}

/** Installe le schéma pgboss et les files. Appelé par le service `migrate` à chaque déploiement. */
export async function installJobInfrastructure(connectionString: string): Promise<void> {
  const boss = createBoss(connectionString, 'installer');
  await boss.start();
  try {
    await ensureQueues(boss);
  } finally {
    await boss.stop({ graceful: false });
  }
}
