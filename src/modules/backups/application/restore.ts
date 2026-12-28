import 'server-only';
import { access, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { runMigrations } from '@/platform/db/migrate';
import { installJobInfrastructure } from '@/platform/jobs/boss';
import { restoreDatabaseNames } from '../domain/restore';
import type { RestoreTools } from './restore-tools';

const exists = (file: string) => access(file).then(() => true, () => false);
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PreparedRestore {
  /** Copie de la base déchiffrée et vérifiée. */
  dump: string;
  /** Nombre d'éléments de la copie (tables, index, données…). */
  entries: number;
  /** Archive des fichiers déchiffrée, ou null. */
  archive: string | null;
}

/**
 * Déchiffre et vérifie les fichiers AVANT de toucher à quoi que ce soit : une phrase fausse ou un fichier
 * abîmé arrête la restauration ici. Les fichiers déchiffrés vont dans `workDir`, à effacer ensuite.
 */
export async function prepareRestore(
  input: { databaseFile: string; filesArchive: string | null; passphrase: string; workDir: string },
  tools: RestoreTools,
): Promise<PreparedRestore> {
  const dump = path.join(input.workDir, 'base.dump');
  await tools.decrypt(input.databaseFile, input.passphrase, dump);
  const entries = await tools.inspectDump(dump);
  if (!entries) throw new Error('La copie de la base est vide.');
  let archive: string | null = null;
  if (input.filesArchive) {
    archive = path.join(input.workDir, 'fichiers.tar');
    await tools.decrypt(input.filesArchive, input.passphrase, archive);
  }
  return { dump, entries, archive };
}

export interface ApplyRestoreInput {
  databaseUrl: string;
  prepared: PreparedRestore;
  /** Dossier des données de l'application : `media/` y est remplacé par celui de l'archive. */
  dataRoot: string;
  migrationsFolder: string;
  /** Supprime l'ancienne base après la bascule (sinon elle est gardée sous un autre nom). */
  dropPrevious: boolean;
  now?: Date;
  log?: (message: string) => void;
}

export interface RestoreResult {
  /** Ancienne base, gardée sous ce nom (null si supprimée ou s'il n'y en avait pas). */
  previousDatabase: string | null;
  /** Ancien dossier des fichiers, gardé sous ce nom (null si aucun). */
  previousMedia: string | null;
  filesRestored: boolean;
}

/** Connexion à la base d'administration du même serveur (création, renommage des bases). */
function adminClient(databaseUrl: string): Client {
  const url = new URL(databaseUrl);
  url.pathname = `/${process.env.RESTORE_ADMIN_DATABASE ?? 'postgres'}`;
  return new Client({ connectionString: url.toString() });
}

const withDatabase = (databaseUrl: string, name: string) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
};

/**
 * Restauration complète, sans état intermédiaire visible :
 * 1. la copie est restaurée dans une base neuve, à côté de l'actuelle, puis mise au niveau du code (migrations) ;
 * 2. bascule en quelques secondes : connexions à l'ancienne base coupées, ancienne base renommée
 *    (`…_avant_<date>`, gardée par sécurité), nouvelle base renommée à sa place ;
 * 3. fichiers du serveur : `media/` remplacé par celui de l'archive (l'ancien est gardé à côté).
 * Une erreur avant la bascule laisse la base actuelle intacte.
 */
export async function applyRestore(input: ApplyRestoreInput, tools: RestoreTools): Promise<RestoreResult> {
  const log = input.log ?? (() => undefined);
  const now = input.now ?? new Date();
  const live = decodeURIComponent(new URL(input.databaseUrl).pathname.slice(1));
  const { staging, previous } = restoreDatabaseNames(live, now);
  const stagingUrl = withDatabase(input.databaseUrl, staging);

  // 0. Fichiers extraits d'abord, à côté de l'actuel : une archive illisible arrête tout avant la bascule.
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const extractDir = path.join(input.dataRoot, `.restauration-${stamp}`);
  if (input.prepared.archive) {
    log('Extraction des fichiers du serveur…');
    await mkdir(extractDir, { recursive: true });
    try {
      await tools.extract(input.prepared.archive, extractDir);
      if (!(await exists(path.join(extractDir, 'media')))) {
        throw new Error(`Archive des fichiers inattendue : pas de dossier media (contenu : ${(await readdir(extractDir)).join(', ') || 'vide'}).`);
      }
    } catch (error) {
      await rm(extractDir, { recursive: true, force: true });
      throw error;
    }
  }

  const admin = adminClient(input.databaseUrl);
  try {
    await admin.connect();
    // 1. Base neuve restaurée à côté de l'actuelle.
    log(`Restauration dans une base neuve (${staging})…`);
    await admin.query(`DROP DATABASE IF EXISTS ${quote(staging)} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${quote(staging)} TEMPLATE template0 ENCODING 'UTF8'`);
    try {
      await tools.restoreDump(input.prepared.dump, stagingUrl);
      log('Mise au niveau de la version actuelle de l’application (migrations)…');
      await runMigrations(stagingUrl, input.migrationsFolder);
      await installJobInfrastructure(stagingUrl);
      await closeInterruptedBackups(stagingUrl, now);
    } catch (error) {
      await admin.query(`DROP DATABASE IF EXISTS ${quote(staging)} WITH (FORCE)`).catch(() => undefined);
      throw error;
    }

    // 2. Bascule.
    log('Bascule vers la base restaurée…');
    const liveExists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [live])).rowCount === 1;
    if (liveExists) await swapOut(admin, live, previous);
    await admin.query(`ALTER DATABASE ${quote(staging)} RENAME TO ${quote(live)}`);
    let previousDatabase: string | null = liveExists ? previous : null;
    if (previousDatabase && input.dropPrevious) {
      await admin.query(`DROP DATABASE ${quote(previousDatabase)} WITH (FORCE)`);
      previousDatabase = null;
    }

    // 3. Fichiers du serveur : simples renommages.
    let previousMedia: string | null = null;
    if (input.prepared.archive) {
      log('Remplacement des fichiers du serveur…');
      const current = path.join(input.dataRoot, 'media');
      if (await exists(current)) {
        previousMedia = path.join(input.dataRoot, `media.avant-restauration-${stamp}`);
        await rename(current, previousMedia);
      }
      await rename(path.join(extractDir, 'media'), current);
    }
    return { previousDatabase, previousMedia, filesRestored: !!input.prepared.archive };
  } finally {
    await admin.end().catch(() => undefined);
    await rm(extractDir, { recursive: true, force: true });
  }
}

/** Renomme la base actuelle après avoir coupé ses connexions (l'application se reconnecte ensuite à la nouvelle). */
async function swapOut(admin: Client, live: string, previous: string): Promise<void> {
  await admin.query(`ALTER DATABASE ${quote(live)} WITH ALLOW_CONNECTIONS false`);
  try {
    for (let attempt = 1; ; attempt += 1) {
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [live]);
      try {
        await admin.query(`ALTER DATABASE ${quote(live)} RENAME TO ${quote(previous)}`);
        break;
      } catch (error) {
        // 55006 : connexions encore ouvertes (en cours de fermeture).
        if ((error as { code?: string }).code !== '55006' || attempt >= 10) throw error;
        await sleep(500);
      }
    }
  } catch (error) {
    await admin.query(`ALTER DATABASE ${quote(live)} WITH ALLOW_CONNECTIONS true`).catch(() => undefined);
    throw error;
  }
  await admin.query(`ALTER DATABASE ${quote(previous)} WITH ALLOW_CONNECTIONS true`);
}

/**
 * La copie a été prise PENDANT une sauvegarde : celle-ci y figure « en cours ». Elle est close, sinon elle
 * bloquerait les sauvegardes suivantes jusqu'à son expiration.
 */
async function closeInterruptedBackups(databaseUrl: string, now: Date): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(
      `UPDATE backup_runs SET status = 'failed', finished_at = $1, error = $2 WHERE status = 'running'`,
      [now, 'En cours au moment de la copie restaurée. Lancez une nouvelle sauvegarde.'],
    );
  } finally {
    await client.end();
  }
}
