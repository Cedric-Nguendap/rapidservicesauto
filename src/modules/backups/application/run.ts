import 'server-only';
import { access, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { and, desc, eq, gte, lt, or } from 'drizzle-orm';
import { raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { dataDir, getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { getIntegration } from '@/platform/integrations';
import { enqueue } from '@/platform/jobs';
import { createLogger } from '@/platform/logger';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { atLocal, backupHealth, coveredToday, dueDay, localDay, nextRun, STALE_RUN_MS, type Attempt, type BackupHealth } from '../domain/schedule';
import { backupMirroredObjects, backupRuns } from '../infra/schema';
import { getBackupConfig, getBackupConfigView, type BackupConfig } from './config';
import { gcsOffsite, gcsSources, type OffsiteStore, type SourceBucket } from './destination';
import { backupDir, storedBackupFiles } from './download';
import { systemTools, type BackupTools, type Producer } from './tools';

const log = createLogger({ service: 'backups' });
const DAY_MS = 86_400_000;
const MIRROR_CONCURRENCY = 4;

/** Ce dont une sauvegarde a besoin ; remplaçable dans les tests. */
export interface BackupDeps {
  tools: BackupTools;
  offsite: OffsiteStore | null;
  sources: SourceBucket[];
  /** Dossier des copies sur le serveur. */
  dir: string;
  /** Dossier des données de l'application (fichiers envoyés dans `media/`). */
  dataRoot: string;
  /** Préfixe des fichiers et des objets : environnement (production, staging…). */
  prefix: string;
  notes: string[];
}

export type DepsResolver = (config: BackupConfig) => Promise<BackupDeps> | BackupDeps;

async function defaultDeps(config: BackupConfig): Promise<BackupDeps> {
  const storage = await getIntegration('storage');
  const gcsStorage = storage.driver === 'gcs' ? storage : null;
  const notes: string[] = [];
  let offsite: OffsiteStore | null = null;
  if (config.destination === 'gcs' && config.bucket) {
    offsite = gcsOffsite({
      bucket: config.bucket,
      projectId: config.projectId ?? gcsStorage?.projectId,
      // Clé propre aux sauvegardes, sinon celle du stockage des fichiers.
      credentials: config.credentials ?? gcsStorage?.credentials,
      keyFilename: config.credentials ? undefined : gcsStorage?.keyFilename,
    });
  }
  let sources: SourceBucket[] = [];
  if (gcsStorage && config.includeFiles) {
    if (offsite) sources = gcsSources(gcsStorage);
    else notes.push('Fichiers Google Cloud non copiés : choisissez la destination Google Cloud pour les sauvegarder.');
  } else if (gcsStorage) {
    notes.push('Copie des fichiers Google Cloud désactivée.');
  }
  return { tools: systemTools, offsite, sources, dir: backupDir(), dataRoot: dataDir(), prefix: getEnv().APP_ENV, notes };
}

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const exists = (file: string) => access(file).then(() => true, () => false);

/** Produit un fichier chiffré ; écrit sous un nom provisoire, renommé seulement s'il est complet. */
async function produce(tools: BackupTools, producer: Producer, passphrase: string, file: string): Promise<number> {
  const partial = `${file}.partial`;
  let bytes = 0;
  const counted = producer.stream.pipe(new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      callback(null, chunk);
    },
  }));
  // On attend la fin des deux commandes, même en cas d'échec, avant d'effacer le fichier provisoire.
  const [encrypted, produced] = await Promise.allSettled([tools.encrypt(counted, passphrase, partial), producer.done]);
  const empty = { status: 'rejected' as const, reason: new Error('Copie vide : la commande n’a rien produit.') };
  const failure = [produced, encrypted].find((r) => r.status === 'rejected') ?? (bytes === 0 ? empty : undefined);
  if (failure) {
    await rm(partial, { force: true });
    throw failure.reason;
  }
  await rename(partial, file);
  return (await stat(file)).size;
}

/** Copie incrémentale des compartiments de stockage : seuls les fichiers nouveaux ou remplacés partent. */
async function mirror(deps: BackupDeps, offsite: OffsiteStore): Promise<{ count: number; bytes: number }> {
  const db = getDb();
  let count = 0;
  let bytes = 0;
  for (const source of deps.sources) {
    const known = new Map((await db.select().from(backupMirroredObjects).where(eq(backupMirroredObjects.visibility, source.visibility))).map((r) => [r.name, r.generation]));
    const pending = new Set<Promise<void>>();
    let failure: unknown = null;
    for await (const object of source.list()) {
      if (failure) break;
      const previous = known.get(object.name);
      if (previous === object.generation) continue;
      // Fichier remplacé depuis la dernière copie : l'ancienne copie est conservée, la nouvelle porte sa génération.
      const copyName = `${deps.prefix}/fichiers/${source.visibility}/${object.name}${previous ? `.v${object.generation}` : ''}`;
      const task = (async () => {
        await offsite.putIfAbsent(copyName, source.read(object.name), object.contentType);
        const row = { visibility: source.visibility, name: object.name, generation: object.generation, copyName, size: object.size, copiedAt: new Date() };
        await db.insert(backupMirroredObjects).values(row).onConflictDoUpdate({ target: [backupMirroredObjects.visibility, backupMirroredObjects.name], set: row });
        count += 1;
        bytes += object.size;
      })().catch((error: unknown) => {
        failure ??= error;
      });
      pending.add(task);
      void task.finally(() => pending.delete(task));
      if (pending.size >= MIRROR_CONCURRENCY) await Promise.race(pending);
    }
    await Promise.all(pending);
    if (failure) throw failure;
  }
  return { count, bytes };
}

/** Supprime les copies du serveur plus anciennes que la durée de conservation. */
async function prune(dir: string, keepDays: number, now: Date): Promise<void> {
  const limit = now.getTime() - keepDays * DAY_MS;
  for (const name of await readdir(dir)) {
    if (!/\.gpg(\.partial)?$/.test(name)) continue;
    const file = path.join(dir, name);
    if ((await stat(file)).mtime.getTime() < limit) await rm(file, { force: true });
  }
}

interface RunResult {
  databaseFile: string;
  databaseBytes: number;
  filesFile: string | null;
  filesBytes: number | null;
  mirroredCount: number;
  mirroredBytes: number;
  offsite: boolean;
}

async function perform(config: BackupConfig & { passphrase: string }, deps: BackupDeps, now: Date): Promise<RunResult> {
  await mkdir(deps.dir, { recursive: true });
  const at = stamp(now);
  const send = async (file: string) => deps.offsite?.upload(path.join(deps.dir, file), `${deps.prefix}/base/${file}`);

  const databaseFile = `${deps.prefix}-base-${at}.dump.gpg`;
  const databaseBytes = await produce(deps.tools, deps.tools.dumpDatabase(), config.passphrase, path.join(deps.dir, databaseFile));
  await send(databaseFile);

  // Fichiers enregistrés sur le serveur (stockage « Serveur », ou envoyés avant le passage à Google Cloud).
  let filesFile: string | null = null;
  let filesBytes: number | null = null;
  if (config.includeFiles && (await exists(path.join(deps.dataRoot, 'media')))) {
    filesFile = `${deps.prefix}-fichiers-${at}.tar.gpg`;
    filesBytes = await produce(deps.tools, deps.tools.archive(deps.dataRoot, 'media'), config.passphrase, path.join(deps.dir, filesFile));
    await send(filesFile);
  }

  const mirrored = deps.offsite ? await mirror(deps, deps.offsite) : { count: 0, bytes: 0 };
  await prune(deps.dir, config.keepDays, now);
  return { databaseFile, databaseBytes, filesFile, filesBytes, mirroredCount: mirrored.count, mirroredBytes: mirrored.bytes, offsite: !!deps.offsite };
}

const isUniqueViolation = (error: unknown) => (error as { code?: string; cause?: { code?: string } }).code === '23505' || (error as { cause?: { code?: string } }).cause?.code === '23505';

export interface RunInput {
  trigger: 'scheduled' | 'manual';
  /** Jour planifié (heure de Libreville), pour une sauvegarde planifiée. */
  day?: string | null;
  requestedBy?: string | null;
}

/**
 * Exécute une sauvegarde complète : base de données, fichiers du serveur, copie hors serveur et des
 * compartiments de stockage, rotation des copies locales. Renvoie l'identifiant de l'exécution, ou null si
 * rien n'a été lancé (désactivée, déjà faite aujourd'hui, ou une autre est en cours).
 * Un échec est enregistré dans l'historique et signalé aux administrateurs.
 */
export async function runBackup(input: RunInput, resolve: DepsResolver = defaultDeps, now = new Date()): Promise<string | null> {
  const db = getDb();
  const config = await getBackupConfig();
  if (!config.passphrase) return null;
  if (input.trigger === 'scheduled') {
    if (!config.enabled || !input.day) return null;
    if (coveredToday(now, config.time, await attemptsOf(input.day, config.time))) return null;
  }

  let deps: BackupDeps | null = null;
  let setupError: unknown = null;
  try {
    deps = await resolve(config);
  } catch (error) {
    setupError = error; // clé illisible… : enregistrée comme un échec, pas perdue dans les journaux
  }
  const runId = uuidv7();
  try {
    await db.insert(backupRuns).values({
      id: runId, trigger: input.trigger, status: 'running', scheduledFor: input.trigger === 'scheduled' ? input.day! : null,
      requestedBy: input.requestedBy ?? null, startedAt: now,
      destination: deps ? (deps.offsite?.label ?? 'Serveur') : config.destination === 'gcs' ? `gs://${config.bucket}` : 'Serveur',
      notes: deps?.notes.join(' ') || null,
    });
  } catch (error) {
    if (isUniqueViolation(error)) return null; // une autre sauvegarde est en cours
    throw error;
  }

  try {
    if (!deps) throw setupError;
    const result = await perform({ ...config, passphrase: config.passphrase }, deps, now);
    await db.update(backupRuns).set({ status: 'succeeded', finishedAt: new Date(), ...result }).where(eq(backupRuns.id, runId));
    log.info('Sauvegarde terminée', { runId, ...result });
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
    log.error('Sauvegarde en échec', { runId, error });
    await db.transaction(async (tx) => {
      await tx.update(backupRuns).set({ status: 'failed', finishedAt: new Date(), error: message }).where(eq(backupRuns.id, runId));
      await raiseAlert(tx, { kind: 'system', title: 'Échec de la sauvegarde', body: message.slice(0, 200), url: '/admin/parametres/sauvegardes', permission: 'settings.manage' });
    });
  }
  return runId;
}

/** Sauvegardes du jour `day` : planifiées pour ce jour, ou manuelles lancées ce jour-là après l'heure réglée. */
async function attemptsOf(day: string, time: string): Promise<Attempt[]> {
  const rows = await getDb().select({ trigger: backupRuns.trigger, status: backupRuns.status, startedAt: backupRuns.startedAt, finishedAt: backupRuns.finishedAt })
    .from(backupRuns)
    .where(or(
      and(eq(backupRuns.trigger, 'scheduled'), eq(backupRuns.scheduledFor, day)),
      and(eq(backupRuns.trigger, 'manual'), gte(backupRuns.startedAt, atLocal(day, time)), lt(backupRuns.startedAt, new Date(atLocal(day, '00:00').getTime() + DAY_MS))),
    ));
  return rows as Attempt[];
}

/** Sauvegardes « en cours » depuis trop longtemps : le worker s'est arrêté pendant l'opération. */
async function failStaleRuns(now: Date): Promise<void> {
  await getDb().update(backupRuns)
    .set({ status: 'failed', finishedAt: now, error: 'Interrompue : le serveur a redémarré pendant la sauvegarde.' })
    .where(and(eq(backupRuns.status, 'running'), lt(backupRuns.startedAt, new Date(now.getTime() - STALE_RUN_MS))));
}

type Dispatch = (input: RunInput) => Promise<unknown>;
const dispatchJob: Dispatch = (input) => enqueue('backup.run', { trigger: input.trigger, day: input.day ?? null, requestedBy: input.requestedBy ?? null }, { singletonKey: 'backup.run' });

/**
 * Appelée toutes les 5 minutes par le worker : lance la sauvegarde du jour dès que l'heure réglée
 * (heure du Gabon) est atteinte. Un changement d'heure dans le back-office s'applique sans redémarrage.
 * Renvoie le jour lancé, ou null.
 */
export async function runDueBackups(now = new Date(), dispatch: Dispatch = dispatchJob): Promise<string | null> {
  await failStaleRuns(now);
  const config = await getBackupConfig();
  if (!config.enabled || !config.passphrase) return null;
  const day = dueDay(now, config.time, await attemptsOf(localDay(now), config.time));
  if (day) await dispatch({ trigger: 'scheduled', day });
  return day;
}

/* ---------- Back-office ---------- */

/** Bouton « Sauvegarder maintenant » : la sauvegarde part en tâche de fond (worker). */
export async function requestBackupNow(actor: Actor, dispatch: Dispatch = dispatchJob): Promise<string> {
  requirePermission(actor, 'settings.manage');
  const config = await getBackupConfig();
  if (!config.passphrase) throw new AppError('PRECONDITION_FAILED', 'Enregistrez d’abord les réglages, avec la phrase de chiffrement.');
  const running = await getDb().select({ id: backupRuns.id }).from(backupRuns).where(eq(backupRuns.status, 'running')).limit(1);
  if (running.length) throw new AppError('CONFLICT', 'Une sauvegarde est déjà en cours.');
  await dispatch({ trigger: 'manual', requestedBy: actor.userId ?? null });
  await recordAudit(getDb(), { actor: toAuditActor(actor), action: 'backup.requested', entityType: 'backup', entityId: 'backup' });
  return 'Sauvegarde lancée. Elle apparaîtra dans l’historique dans quelques instants (actualisez la page).';
}

export type BackupRun = typeof backupRuns.$inferSelect;

export interface BackupOverview {
  config: Awaited<ReturnType<typeof getBackupConfigView>>;
  runs: BackupRun[];
  lastSuccess: BackupRun | null;
  running: boolean;
  health: BackupHealth;
  next: Date | null;
  /** L'heure réglée est passée et la sauvegarde du jour reste à faire : elle part dans les prochaines minutes. */
  imminent: boolean;
  /** Copies encore présentes sur le serveur, donc téléchargeables. */
  stored: Set<string>;
}

export async function getBackupOverview(actor: Actor, now = new Date(), dir = backupDir()): Promise<BackupOverview> {
  const config = await getBackupConfigView(actor);
  const db = getDb();
  const runs = await db.select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(30);
  const [lastSuccess] = await db.select().from(backupRuns).where(eq(backupRuns.status, 'succeeded')).orderBy(desc(backupRuns.startedAt)).limit(1);
  const finished = runs.find((r) => r.status !== 'running');
  const next = config.enabled && config.hasPassphrase ? nextRun(now, config.time, await attemptsOf(localDay(now), config.time)) : null;
  return {
    config, runs, lastSuccess: lastSuccess ?? null, running: runs.some((r) => r.status === 'running'),
    health: backupHealth({ enabled: config.enabled && config.hasPassphrase, lastSuccess: lastSuccess?.finishedAt ?? null, lastStatus: (finished?.status as 'succeeded' | 'failed' | undefined) ?? null, now }),
    next, imminent: !!next && next.getTime() <= now.getTime(),
    stored: await storedBackupFiles(dir),
  };
}

/** État pour le tableau de bord : seulement pour ceux qui règlent les sauvegardes, et seulement s'il y a un souci. */
export async function backupWarning(actor: Actor, now = new Date()): Promise<BackupHealth | null> {
  if (!actor.permissions.has('settings.manage')) return null;
  const { health } = await getBackupOverview(actor, now);
  return health === 'ok' ? null : health;
}

/**
 * Essai de la configuration ENREGISTRÉE sans faire de sauvegarde : outils présents, dossier du serveur
 * accessible, écriture dans le compartiment des sauvegardes, lecture des compartiments de stockage.
 */
export async function testBackupConfig(actor: Actor, resolve: DepsResolver = defaultDeps): Promise<string> {
  requirePermission(actor, 'settings.manage');
  const config = await getBackupConfig();
  const deps = await resolve(config);
  const done: string[] = [];
  try {
    const versions = await deps.tools.versions();
    const missing = [!versions.pgDump && 'pg_dump', !versions.gpg && 'gpg'].filter(Boolean);
    if (missing.length) throw new AppError('PRECONDITION_FAILED', `Outil(s) absent(s) du serveur : ${missing.join(', ')}. Redéployez la dernière version de l’application.`);
    done.push(`${versions.pgDump}, ${versions.gpg}`);
    await mkdir(deps.dir, { recursive: true });
    const probe = path.join(deps.dir, `.controle-${uuidv7()}`);
    await writeFile(probe, 'ok');
    await rm(probe, { force: true });
    done.push('dossier du serveur accessible');
    if (deps.offsite) {
      await deps.offsite.putIfAbsent(`${deps.prefix}/base/controle-${stamp(new Date())}.txt`, Readable.from(['Contrôle de la configuration des sauvegardes.']), 'text/plain');
      done.push(`écriture dans ${deps.offsite.label} réussie`);
    }
    for (const source of deps.sources) {
      for await (const object of source.list()) {
        void object;
        break;
      }
    }
    if (deps.sources.length) done.push('compartiments de stockage lisibles');
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('PRECONDITION_FAILED', `Échec du test${done.length ? ` (réussi : ${done.join(', ')})` : ''} : ${(error as Error).message.slice(0, 300)}`);
  }
  return `Configuration prête : ${done.join(' ; ')}.${deps.notes.length ? ` ${deps.notes.join(' ')}` : ''}`;
}
