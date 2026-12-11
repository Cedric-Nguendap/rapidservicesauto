import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

const MIGRATION_LOCK_ID = 726_431_001;

/**
 * Applique les migrations SQL du dossier indiqué.
 * Un verrou consultatif PostgreSQL empêche deux exécutions simultanées (deux déploiements).
 */
export async function runMigrations(connectionString: string, migrationsFolder: string): Promise<void> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    await client.end();
  }
}
