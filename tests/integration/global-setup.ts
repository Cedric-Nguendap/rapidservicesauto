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
 *
 * Variante sans Docker (CI sans Docker-in-Docker, poste où les conteneurs ne démarrent pas) :
 * `TEST_DATABASE_URL` désigne une base VIDE dédiée aux tests, dont le nom contient « test ».
 */
export async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_URL;
  if (external && !/test/i.test(new URL(external).pathname)) {
    throw new Error('TEST_DATABASE_URL doit désigner une base dédiée aux tests (son nom doit contenir « test »).');
  }
  if (!external) container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const databaseUrl = external ?? container!.getConnectionUri();
  await runMigrations(databaseUrl, path.resolve(__dirname, '../../drizzle'));
  await installJobInfrastructure(databaseUrl);
  project.provide('databaseUrl', databaseUrl);
}

export async function teardown() {
  await container?.stop();
}
