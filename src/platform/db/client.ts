import 'server-only';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getEnv } from '@/platform/config/env';
import { logger } from '@/platform/logger';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
/** Connexion transactionnelle (paramètre `tx` des callbacks de `db.transaction`). */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Exécuteur accepté par les dépôts : la base ou une transaction en cours. */
export type Executor = Database | Transaction;

interface DbState {
  pool: Pool;
  db: Database;
}

// Conservé sur globalThis pour éviter d'ouvrir un pool à chaque rechargement à chaud en développement.
const globalState = globalThis as unknown as { __rsaDb?: DbState };

export function createDatabase(connectionString: string, max = 10): DbState {
  const pool = new Pool({ connectionString, max, idleTimeoutMillis: 30_000 });
  pool.on('error', (error) => logger.error('Erreur inattendue du pool PostgreSQL', { error }));
  return { pool, db: drizzle(pool, { schema, casing: 'snake_case' }) };
}

function state(): DbState {
  if (!globalState.__rsaDb) {
    const env = getEnv();
    globalState.__rsaDb = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  }
  return globalState.__rsaDb;
}

export function getDb(): Database {
  return state().db;
}

export function getPool(): Pool {
  return state().pool;
}

export async function closeDb(): Promise<void> {
  const current = globalState.__rsaDb;
  globalState.__rsaDb = undefined;
  await current?.pool.end();
}
