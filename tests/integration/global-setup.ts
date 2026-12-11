import path from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../../src/platform/db/migrate';
import { installJobInfrastructure } from '../../src/platform/jobs/boss';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

/**
 * Démarre un PostgreSQL 16 éphémère (même version que la production), applique les migrations
 * réelles et installe pg-boss. Chaque exécution part d'une base vierge.
 */
export async function setup(project: TestProject) {
  container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const databaseUrl = container.getConnectionUri();
  await runMigrations(databaseUrl, path.resolve(__dirname, '../../drizzle'));
  await installJobInfrastructure(databaseUrl);
  project.provide('databaseUrl', databaseUrl);
}

export async function teardown() {
  await container?.stop();
}
