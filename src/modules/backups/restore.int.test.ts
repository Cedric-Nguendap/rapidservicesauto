import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/platform/db/migrate';
import { applyRestore, prepareRestore, type PreparedRestore, type RestoreTools } from './index';

/**
 * Restauration complète sur un vrai PostgreSQL (conteneur de test), dans des bases dédiées
 * `restore_live*` : la base des autres tests n'est jamais touchée. pg_restore et gpg sont remplacés par des
 * doublures (les vrais outils sont vérifiés avec l'image Docker, voir docs/deploiement-vps.md §5).
 */
const MIGRATIONS = path.resolve('drizzle');
const NOW = new Date('2026-12-28T14:05:09Z');
const serverUrl = (database: string) => {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${database}`;
  return url.toString();
};

async function sql<T = Record<string, unknown>>(database: string, text: string, values: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: serverUrl(database) });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as T[];
  } finally {
    await client.end();
  }
}
const databases = async () => (await sql<{ datname: string }>('postgres', "SELECT datname FROM pg_database WHERE datname LIKE 'restore_live%' ORDER BY 1")).map((r) => r.datname);

let restoreFails = false;
/** « pg_restore » : base au niveau du code, une donnée repère, et une sauvegarde « en cours » (copie prise pendant une sauvegarde). */
const tools: RestoreTools = {
  decrypt: async (file, passphrase, out) => {
    if (passphrase !== 'bonne phrase') throw new Error('Phrase de chiffrement incorrecte pour ce fichier.');
    await writeFile(out, `clair:${await readFile(file, 'utf8')}`);
  },
  inspectDump: async (file) => ((await readFile(file, 'utf8')).includes('vide') ? 0 : 112),
  restoreDump: async (_file, databaseUrl) => {
    if (restoreFails) throw new Error('pg_restore a échoué (code 1) : fichier tronqué');
    await runMigrations(databaseUrl, MIGRATIONS);
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await client.query("CREATE TABLE repere (origine text); INSERT INTO repere VALUES ('sauvegarde')");
    await client.query("INSERT INTO backup_runs (id, trigger, status, started_at, destination) VALUES ('01900000-0000-7000-8000-000000000001', 'scheduled', 'running', now(), 'Serveur')");
    await client.end();
  },
  extract: async (_archive, dir) => {
    await mkdir(path.join(dir, 'media', 'public'), { recursive: true });
    await writeFile(path.join(dir, 'media', 'public', 'restaure.webp'), 'image restaurée');
  },
};

let work: string;
const prepared = (archive: boolean): PreparedRestore => ({ dump: path.join(work, 'base.dump'), entries: 112, archive: archive ? path.join(work, 'fichiers.tar') : null });

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'rsa-restore-'));
});

afterAll(async () => {
  for (const name of await databases()) await sql('postgres', `DROP DATABASE "${name}" WITH (FORCE)`);
  await rm(work, { recursive: true, force: true });
});

beforeEach(async () => {
  restoreFails = false;
  for (const name of await databases()) await sql('postgres', `DROP DATABASE "${name}" WITH (FORCE)`);
  // Base « actuelle » : au niveau du code, avec une donnée qui doit disparaître.
  await sql('postgres', 'CREATE DATABASE restore_live');
  await runMigrations(serverUrl('restore_live'), MIGRATIONS);
  await sql('restore_live', "CREATE TABLE repere (origine text); INSERT INTO repere VALUES ('actuelle')");
  await rm(path.join(work, 'data'), { recursive: true, force: true });
  await mkdir(path.join(work, 'data', 'media', 'public'), { recursive: true });
  await writeFile(path.join(work, 'data', 'media', 'public', 'actuel.webp'), 'image actuelle');
});

describe('préparation', () => {
  it('déchiffre et vérifie avant toute modification', async () => {
    await writeFile(path.join(work, 'copie.dump.gpg'), 'données');
    const ready = await prepareRestore({ databaseFile: path.join(work, 'copie.dump.gpg'), filesArchive: null, passphrase: 'bonne phrase', workDir: work }, tools);
    expect(ready).toMatchObject({ entries: 112, archive: null });
    expect(await readFile(ready.dump, 'utf8')).toBe('clair:données');

    await expect(prepareRestore({ databaseFile: path.join(work, 'copie.dump.gpg'), filesArchive: null, passphrase: 'fausse', workDir: work }, tools))
      .rejects.toThrow(/Phrase de chiffrement incorrecte/);
    await writeFile(path.join(work, 'vide.dump.gpg'), 'vide');
    await expect(prepareRestore({ databaseFile: path.join(work, 'vide.dump.gpg'), filesArchive: null, passphrase: 'bonne phrase', workDir: work }, tools))
      .rejects.toThrow(/vide/);
  });
});

describe('restauration complète', () => {
  it('remplace la base et les fichiers, en gardant les anciens, même avec l’application connectée', async () => {
    // Connexion de l'application ouverte sur la base actuelle : coupée par la bascule.
    const app = new Client({ connectionString: serverUrl('restore_live') });
    app.on('error', () => undefined);
    await app.connect();

    const result = await applyRestore({
      databaseUrl: serverUrl('restore_live'), prepared: prepared(true), dataRoot: path.join(work, 'data'),
      migrationsFolder: MIGRATIONS, dropPrevious: false, now: NOW,
    }, tools);
    await app.end().catch(() => undefined);

    expect(result).toEqual({
      previousDatabase: 'restore_live_avant_20261228_140509',
      previousMedia: path.join(work, 'data', 'media.avant-restauration-20261228T140509Z'),
      filesRestored: true,
    });
    expect(await databases()).toEqual(['restore_live', 'restore_live_avant_20261228_140509']);
    expect(await sql('restore_live', 'SELECT origine FROM repere')).toEqual([{ origine: 'sauvegarde' }]);
    expect(await sql('restore_live_avant_20261228_140509', 'SELECT origine FROM repere')).toEqual([{ origine: 'actuelle' }]);
    // La sauvegarde « en cours » dans la copie est close : elle ne bloque pas les suivantes.
    expect(await sql('restore_live', 'SELECT status, error FROM backup_runs')).toEqual([{ status: 'failed', error: 'En cours au moment de la copie restaurée. Lancez une nouvelle sauvegarde.' }]);
    // Files de tâches prêtes dans la base restaurée.
    expect((await sql('restore_live', "SELECT count(*)::int AS n FROM information_schema.schemata WHERE schema_name = 'pgboss'"))[0]).toEqual({ n: 1 });

    expect(await readdir(path.join(work, 'data', 'media', 'public'))).toEqual(['restaure.webp']);
    expect(await readdir(path.join(result.previousMedia!, 'public'))).toEqual(['actuel.webp']);
    expect((await readdir(path.join(work, 'data'))).filter((name) => name.startsWith('.restauration'))).toEqual([]);
  });

  it('supprime l’ancienne base sur demande, et ne touche pas aux fichiers sans archive', async () => {
    const result = await applyRestore({
      databaseUrl: serverUrl('restore_live'), prepared: prepared(false), dataRoot: path.join(work, 'data'),
      migrationsFolder: MIGRATIONS, dropPrevious: true, now: NOW,
    }, tools);
    expect(result).toEqual({ previousDatabase: null, previousMedia: null, filesRestored: false });
    expect(await databases()).toEqual(['restore_live']);
    expect(await readdir(path.join(work, 'data', 'media', 'public'))).toEqual(['actuel.webp']);
  });

  it('laisse la base actuelle intacte si la restauration échoue', async () => {
    restoreFails = true;
    await expect(applyRestore({
      databaseUrl: serverUrl('restore_live'), prepared: prepared(true), dataRoot: path.join(work, 'data'),
      migrationsFolder: MIGRATIONS, dropPrevious: false, now: NOW,
    }, tools)).rejects.toThrow(/fichier tronqué/);
    expect(await databases()).toEqual(['restore_live']);
    expect(await sql('restore_live', 'SELECT origine FROM repere')).toEqual([{ origine: 'actuelle' }]);
    expect(await readdir(path.join(work, 'data', 'media', 'public'))).toEqual(['actuel.webp']);
  });

  it('vérifie l’archive des fichiers avant de toucher à la base', async () => {
    await expect(applyRestore({
      databaseUrl: serverUrl('restore_live'), prepared: prepared(true), dataRoot: path.join(work, 'data'),
      migrationsFolder: MIGRATIONS, dropPrevious: false, now: NOW,
    }, { ...tools, extract: async () => undefined })).rejects.toThrow(/pas de dossier media/);
    expect(await databases()).toEqual(['restore_live']);
    expect(await sql('restore_live', 'SELECT origine FROM repere')).toEqual([{ origine: 'actuelle' }]);
    expect(await readdir(path.join(work, 'data'))).toEqual(['media']);
  });

  it('restaure aussi sur un serveur neuf, sans base existante', async () => {
    await sql('postgres', 'DROP DATABASE restore_live WITH (FORCE)');
    const result = await applyRestore({
      databaseUrl: serverUrl('restore_live'), prepared: prepared(false), dataRoot: path.join(work, 'data'),
      migrationsFolder: MIGRATIONS, dropPrevious: false, now: NOW,
    }, tools);
    expect(result.previousDatabase).toBeNull();
    expect(await sql('restore_live', 'SELECT origine FROM repere')).toEqual([{ origine: 'sauvegarde' }]);
  });
});
