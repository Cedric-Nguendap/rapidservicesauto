import { mkdtemp, mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { staffAlerts } from '@/platform/alerts/schema';
import { auditLogs } from '@/platform/audit/schema';
import { getDb } from '@/platform/db/client';
import { integrationConfigs } from '@/platform/integrations/schema';
import { systemActor, type Actor } from '@/platform/rbac';
import { backupMirroredObjects, backupRuns } from './infra/schema';
import {
  getBackupConfig, getBackupOverview, openBackupFile, requestBackupNow, runBackup, runDueBackups, saveBackupConfig, testBackupConfig,
  type BackupConfigInput, type BackupDeps, type BackupTools, type OffsiteStore, type RunInput, type SourceBucket,
} from './index';

const root = systemActor('test');
const viewer: Actor = { type: 'user', userId: null as unknown as string, name: 'Comptable', isStaff: true, permissions: new Set(['settings.read']) };
const PASS = 'une phrase de chiffrement de test';

const input = (over: Partial<BackupConfigInput> = {}): BackupConfigInput => ({
  enabled: true, time: '02:30', keepDays: 7, destination: 'gcs', bucket: 'rsa-sauvegardes-test', projectId: null,
  credentials: JSON.stringify({ client_email: 'sauvegardes@projet.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nfictive\n-----END PRIVATE KEY-----\n' }),
  includeFiles: true, passphrase: PASS, ...over,
});

/* ---------- Doublures : outils système, compartiments Google Cloud ---------- */

let failDump = false;
const tools: BackupTools = {
  dumpDatabase: () => ({ stream: Readable.from([Buffer.from('PGDMP base')]), done: failDump ? Promise.reject(new Error('pg_dump a échoué (code 1) : connexion refusée')) : Promise.resolve() }),
  archive: (_root, entry) => ({ stream: Readable.from([Buffer.from(`TAR ${entry}`)]), done: Promise.resolve() }),
  encrypt: async (source, passphrase, outFile) => writeFile(outFile, `ENC[${passphrase.length}]:${await text(source)}`),
  versions: async () => ({ pgDump: 'pg_dump (PostgreSQL) 16.4', gpg: 'gpg (GnuPG) 2.4.7' }),
};

class FakeOffsite implements OffsiteStore {
  readonly label = 'gs://rsa-sauvegardes-test';
  objects = new Map<string, string>();
  async upload(localFile: string, key: string) {
    this.objects.set(key, await readFile(localFile, 'utf8'));
  }
  async putIfAbsent(key: string, body: Readable) {
    const content = await text(body);
    if (this.objects.has(key)) return false;
    this.objects.set(key, content);
    return true;
  }
}

const bucketFiles = new Map<string, { generation: string; body: string }>();
const source: SourceBucket = {
  visibility: 'private',
  async *list() {
    for (const [name, file] of bucketFiles) yield { name, generation: file.generation, size: file.body.length };
  },
  read: (name) => Readable.from([Buffer.from(bucketFiles.get(name)!.body)]),
};

let dir: string;
let offsite: FakeOffsite;
const deps = (over: Partial<BackupDeps> = {}) => (): BackupDeps => ({
  tools, offsite, sources: [source], dir: path.join(dir, 'backups'), dataRoot: path.join(dir, 'data'), prefix: 'test', notes: [], ...over,
});
const lastRun = async () => (await getDb().select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(1))[0]!;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rsa-backups-'));
  await mkdir(path.join(dir, 'data', 'media', 'public'), { recursive: true });
  await writeFile(path.join(dir, 'data', 'media', 'public', 'logo.webp'), 'image');
});

afterAll(async () => {
  await getDb().delete(integrationConfigs).where(eq(integrationConfigs.code, 'backup'));
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  failDump = false;
  offsite = new FakeOffsite();
  await getDb().delete(backupRuns);
});

describe('réglages des sauvegardes', () => {
  it('sont réservés à ceux qui gèrent les paramètres', async () => {
    await expect(saveBackupConfig(viewer, input())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('exigent une phrase de chiffrement suffisante, un compartiment valide et une clé', async () => {
    await expect(saveBackupConfig(root, input({ passphrase: null }))).rejects.toMatchObject({ details: { fieldErrors: { passphrase: expect.stringMatching(/Obligatoire/) } } });
    await expect(saveBackupConfig(root, input({ passphrase: 'trop courte' }))).rejects.toMatchObject({ details: { fieldErrors: { passphrase: expect.stringMatching(/16 caractères/) } } });
    await expect(saveBackupConfig(root, input({ bucket: 'Mauvais Nom' }))).rejects.toMatchObject({ details: { fieldErrors: { bucket: expect.any(String) } } });
    // Stockage des fichiers sur le serveur : pas de clé Google Cloud à reprendre.
    await expect(saveBackupConfig(root, input({ credentials: null }))).rejects.toMatchObject({ details: { fieldErrors: { credentials: expect.stringMatching(/Obligatoire/) } } });
    await expect(saveBackupConfig(root, input({ credentials: '{"type":"autre"}' }))).rejects.toMatchObject({ details: { fieldErrors: { credentials: expect.stringMatching(/compte de service/) } } });
    await expect(saveBackupConfig(root, input({ time: '24:00' }))).rejects.toMatchObject({ details: { fieldErrors: { time: expect.any(String) } } });
  });

  it('chiffrent les secrets et conservent ceux laissés vides', async () => {
    await saveBackupConfig(root, input({ bucket: 'gs://rsa-sauvegardes-test/' }));
    const [row] = await getDb().select().from(integrationConfigs).where(eq(integrationConfigs.code, 'backup'));
    expect(row!.secrets).not.toContain(PASS);
    expect(row!.settings).toMatchObject({ enabled: true, time: '02:30', keepDays: 7, bucket: 'rsa-sauvegardes-test' });

    await saveBackupConfig(root, input({ passphrase: null, credentials: null, time: '23:15' }));
    const config = await getBackupConfig();
    expect(config).toMatchObject({ enabled: true, time: '23:15', destination: 'gcs', passphrase: PASS });
    expect(config.credentials).toMatchObject({ client_email: 'sauvegardes@projet.iam.gserviceaccount.com' });

    const view = (await getBackupOverview(viewer)).config;
    expect(view).toMatchObject({ hasPassphrase: true, hasCredentials: true, time: '23:15' });
    expect(view).not.toHaveProperty('passphrase');
  });
});

describe('exécution d’une sauvegarde', () => {
  beforeAll(async () => {
    await saveBackupConfig(root, input({ passphrase: PASS }));
    bucketFiles.clear();
    bucketFiles.set('demandes/a.webp', { generation: '1', body: 'photo A' });
    bucketFiles.set('factures/f.pdf', { generation: '1', body: 'facture' });
    await getDb().delete(backupMirroredObjects);
  });

  it('chiffre la base et les fichiers, les copie hors serveur avec les compartiments de stockage', async () => {
    const runId = await runBackup({ trigger: 'manual', requestedBy: null }, deps());
    const run = await lastRun();
    expect(run).toMatchObject({ id: runId, status: 'succeeded', trigger: 'manual', destination: 'gs://rsa-sauvegardes-test', offsite: true, mirroredCount: 2, error: null });
    expect(run.databaseFile).toMatch(/^test-base-\d{8}T\d{6}Z\.dump\.gpg$/);
    expect(run.filesFile).toMatch(/^test-fichiers-.*\.tar\.gpg$/);

    const local = await readdir(path.join(dir, 'backups'));
    expect(local.sort()).toEqual([run.databaseFile, run.filesFile].sort());
    expect(await readFile(path.join(dir, 'backups', run.databaseFile!), 'utf8')).toBe(`ENC[${PASS.length}]:PGDMP base`);
    expect([...offsite.objects.keys()].sort()).toEqual([
      `test/base/${run.databaseFile}`, `test/base/${run.filesFile}`, 'test/fichiers/private/demandes/a.webp', 'test/fichiers/private/factures/f.pdf',
    ].sort());
  });

  it('ne recopie que les fichiers nouveaux ou remplacés', async () => {
    bucketFiles.set('demandes/b.webp', { generation: '1', body: 'photo B' });
    bucketFiles.set('demandes/a.webp', { generation: '2', body: 'photo A modifiée' });
    await runBackup({ trigger: 'manual' }, deps());
    expect(await lastRun()).toMatchObject({ status: 'succeeded', mirroredCount: 2 });
    expect(offsite.objects.get('test/fichiers/private/demandes/b.webp')).toBe('photo B');
    expect(offsite.objects.get('test/fichiers/private/demandes/a.webp.v2')).toBe('photo A modifiée');

    await runBackup({ trigger: 'manual' }, deps());
    expect((await lastRun()).mirroredCount).toBe(0);
  });

  it('supprime les copies du serveur plus anciennes que la durée de conservation', async () => {
    const old = path.join(dir, 'backups', 'test-base-20200101T000000Z.dump.gpg');
    await writeFile(old, 'ancienne');
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    await utimes(old, tenDaysAgo, tenDaysAgo);
    await runBackup({ trigger: 'manual' }, deps());
    expect(await readdir(path.join(dir, 'backups'))).not.toContain('test-base-20200101T000000Z.dump.gpg');
  });

  it('enregistre un échec, ne laisse pas de fichier incomplet et prévient les administrateurs', async () => {
    failDump = true;
    const before = await readdir(path.join(dir, 'backups'));
    await runBackup({ trigger: 'manual' }, deps());
    const run = await lastRun();
    expect(run).toMatchObject({ status: 'failed', error: expect.stringMatching(/pg_dump a échoué/) });
    expect(run.finishedAt).not.toBeNull();
    expect(await readdir(path.join(dir, 'backups'))).toEqual(before);
    const [alert] = await getDb().select().from(staffAlerts).where(eq(staffAlerts.kind, 'system')).orderBy(desc(staffAlerts.createdAt)).limit(1);
    expect(alert).toMatchObject({ title: 'Échec de la sauvegarde', permission: 'settings.manage', url: '/admin/parametres/sauvegardes' });
    expect((await getBackupOverview(root)).health).toBe('failed');
  });

  it('refuse une copie vide (commande sans sortie)', async () => {
    await runBackup({ trigger: 'manual' }, deps({ tools: { ...tools, archive: () => ({ stream: Readable.from([]), done: Promise.resolve() }) } }));
    expect(await lastRun()).toMatchObject({ status: 'failed', error: 'Copie vide : la commande n’a rien produit.' });
    expect((await readdir(path.join(dir, 'backups'))).filter((name) => name.endsWith('.partial'))).toEqual([]);
  });

  it('enregistre aussi une configuration inutilisable comme un échec', async () => {
    await runBackup({ trigger: 'manual' }, () => {
      throw new Error('Clé Google Cloud illisible');
    });
    expect(await lastRun()).toMatchObject({ status: 'failed', destination: 'gs://rsa-sauvegardes-test', error: 'Clé Google Cloud illisible' });
  });

  it('sauvegarde sur le serveur seulement, en le signalant', async () => {
    await runBackup({ trigger: 'manual' }, deps({ offsite: null, sources: [], notes: ['Fichiers Google Cloud non copiés.'] }));
    expect(await lastRun()).toMatchObject({ status: 'succeeded', destination: 'Serveur', offsite: false, notes: 'Fichiers Google Cloud non copiés.' });
  });

  it('ne lance jamais deux sauvegardes en même temps', async () => {
    await getDb().insert(backupRuns).values({ trigger: 'manual', status: 'running', destination: 'Serveur' });
    expect(await runBackup({ trigger: 'manual' }, deps())).toBeNull();
    await expect(requestBackupNow(root, async () => undefined)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('planification', () => {
  const calls: RunInput[] = [];
  const dispatch = async (run: RunInput) => {
    calls.push(run);
  };
  // 27 décembre 2026 à Libreville (UTC+1).
  const at = (time: string) => new Date(`2026-12-27T${time}:00+01:00`);

  beforeEach(async () => {
    calls.length = 0;
    await saveBackupConfig(root, input({ passphrase: null, credentials: null, time: '02:30' }));
  });

  it('déclenche la sauvegarde du jour à l’heure réglée (heure du Gabon)', async () => {
    expect(await runDueBackups(at('02:00'), dispatch)).toBeNull();
    expect(await runDueBackups(at('02:35'), dispatch)).toBe('2026-12-27');
    expect(calls).toEqual([{ trigger: 'scheduled', day: '2026-12-27' }]);
  });

  it('ne refait pas une sauvegarde planifiée déjà réussie, ni désactivée', async () => {
    await runBackup({ trigger: 'scheduled', day: '2026-12-27' }, deps(), at('02:35'));
    expect(await lastRun()).toMatchObject({ status: 'succeeded', scheduledFor: '2026-12-27' });
    expect(await runDueBackups(at('03:00'), dispatch)).toBeNull();
    expect(await runBackup({ trigger: 'scheduled', day: '2026-12-27' }, deps(), at('03:00'))).toBeNull();

    await saveBackupConfig(root, input({ enabled: false, passphrase: null, credentials: null }));
    expect(await runDueBackups(at('02:35'), dispatch)).toBeNull();
    expect(await runBackup({ trigger: 'scheduled', day: '2026-12-28' }, deps())).toBeNull();
  });

  it('ne double pas une sauvegarde manuelle faite après l’heure réglée', async () => {
    await runBackup({ trigger: 'manual' }, deps(), at('12:38'));
    expect(await runDueBackups(at('12:40'), dispatch)).toBeNull();
    expect((await getBackupOverview(root, at('12:40'))).next).toEqual(new Date('2026-12-28T02:30:00+01:00'));
  });

  it('clôt une sauvegarde interrompue par un redémarrage', async () => {
    await getDb().insert(backupRuns).values({ trigger: 'scheduled', status: 'running', scheduledFor: '2026-12-27', destination: 'Serveur', startedAt: at('02:30') });
    expect(await runDueBackups(at('09:00'), dispatch)).toBeNull();
    expect(await lastRun()).toMatchObject({ status: 'failed', error: expect.stringMatching(/Interrompue/) });
    expect(await runDueBackups(at('09:31'), dispatch)).toBe('2026-12-27'); // nouvel essai 30 minutes plus tard
  });
});

describe('back-office', () => {
  it('lance une sauvegarde à la demande et la trace', async () => {
    const calls: RunInput[] = [];
    await expect(requestBackupNow(viewer, async () => undefined)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await requestBackupNow(root, async (run) => {
      calls.push(run);
    })).toMatch(/Sauvegarde lancée/);
    expect(calls).toEqual([{ trigger: 'manual', requestedBy: null }]);
  });

  it('teste la configuration enregistrée sans faire de sauvegarde', async () => {
    const message = await testBackupConfig(root, deps());
    expect(message).toMatch(/pg_dump \(PostgreSQL\) 16\.4/);
    expect(message).toMatch(/écriture dans gs:\/\/rsa-sauvegardes-test réussie/);
    expect(message).toMatch(/compartiments de stockage lisibles/);
    await expect(testBackupConfig(root, deps({ tools: { ...tools, versions: async () => ({ pgDump: null, gpg: 'gpg 2.4' }) } })))
      .rejects.toThrow(/pg_dump/);
    expect(await getDb().select().from(backupRuns)).toEqual([]);
  });

  it('résume l’état et la prochaine sauvegarde', async () => {
    await runBackup({ trigger: 'manual' }, deps());
    const overview = await getBackupOverview(viewer);
    expect(overview).toMatchObject({ health: 'ok', running: false });
    expect(overview.lastSuccess?.status).toBe('succeeded');
    expect(overview.next).toBeInstanceOf(Date);
  });

  it('télécharge les copies chiffrées encore sur le serveur, et le trace', async () => {
    const runId = (await runBackup({ trigger: 'manual' }, deps()))!;
    const run = await lastRun();
    const backups = path.join(dir, 'backups');
    expect((await getBackupOverview(root, new Date(), backups)).stored.has(run.databaseFile!)).toBe(true);

    await expect(openBackupFile(viewer, runId, 'base', backups)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const base = await openBackupFile(root, runId, 'base', backups);
    expect(base).toMatchObject({ filename: run.databaseFile });
    expect(await text(base.stream)).toBe(`ENC[${PASS.length}]:PGDMP base`);
    const files = await openBackupFile(root, runId, 'fichiers', backups);
    expect(await text(files.stream)).toBe(`ENC[${PASS.length}]:TAR media`);
    const audit = await getDb().select().from(auditLogs).where(eq(auditLogs.entityId, runId));
    expect(audit.map((a) => a.action)).toEqual(['backup.downloaded', 'backup.downloaded']);

    // Copie supprimée par la rotation : plus proposée, et un message clair si le lien est rouvert.
    await rm(path.join(backups, run.databaseFile!));
    expect((await getBackupOverview(root, new Date(), backups)).stored.has(run.databaseFile!)).toBe(false);
    await expect(openBackupFile(root, runId, 'base', backups)).rejects.toThrow(/reste disponible dans le compartiment Google Cloud/);
  });

  it('ne propose rien pour une sauvegarde en échec ou inconnue', async () => {
    failDump = true;
    const failed = (await runBackup({ trigger: 'manual' }, deps()))!;
    await expect(openBackupFile(root, failed, 'base', path.join(dir, 'backups'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(openBackupFile(root, '00000000-0000-7000-8000-000000000000', 'base', path.join(dir, 'backups'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
