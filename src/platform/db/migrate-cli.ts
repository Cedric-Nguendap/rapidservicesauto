/**
 * Point d'entrée en ligne de commande des migrations.
 * - Production : service `migrate` (node dist/migrate.js), avant le démarrage de `web` et `worker`.
 * - Développement : `pnpm db:migrate`.
 */
import path from 'node:path';
import { installJobInfrastructure } from '@/platform/jobs/boss';
import { createLogger } from '@/platform/logger';
import { runMigrations } from './migrate';

const log = createLogger({ service: 'migrate' });

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    log.error('DATABASE_URL est obligatoire pour appliquer les migrations');
    process.exit(1);
  }
  const migrationsFolder = process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'drizzle');
  log.info('Application des migrations', { migrationsFolder });
  await runMigrations(connectionString, migrationsFolder);
  log.info('Migrations appliquées');

  // Schéma pg-boss et files de tâches : installés ici pour que web et worker démarrent sur une base prête.
  await installJobInfrastructure(connectionString);
  log.info('Files de tâches prêtes');
}

main().catch((error: unknown) => {
  log.error('Échec des migrations', { error });
  process.exit(1);
});
