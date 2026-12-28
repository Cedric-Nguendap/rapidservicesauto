import 'server-only';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { dockerHost, msysPath } from '../domain/restore';

/**
 * Outils système de la restauration : gpg (déchiffrement), pg_restore, tar.
 * Dans l'image Docker ils sont installés. Sur un poste Windows de développement : gpg de Git pour Windows,
 * et pg_restore lancé dans un conteneur postgres:16 si le client PostgreSQL n'est pas installé.
 */
export interface RestoreTools {
  /** Déchiffre `file` dans `outFile`. Rejette avec un message clair si la phrase est fausse. */
  decrypt(file: string, passphrase: string, outFile: string): Promise<void>;
  /** Vérifie une copie de base (pg_restore --list) ; renvoie le nombre d'éléments qu'elle contient. */
  inspectDump(file: string): Promise<number>;
  /** Restaure la copie dans la base (vide) désignée par `databaseUrl`. */
  restoreDump(file: string, databaseUrl: string): Promise<void>;
  /** Extrait une archive tar dans `dir`. */
  extract(archive: string, dir: string): Promise<void>;
}

interface Command {
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** Fichier envoyé sur l'entrée standard. */
  input?: string;
  /** Fichier recevant la sortie standard (sinon, la sortie est renvoyée). */
  output?: string;
}

function exec({ command, args, env, input, output }: Command): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const pending: Promise<unknown>[] = [];
    child.stderr.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8')).slice(-4000)));
    if (output) pending.push(pipeline(child.stdout, createWriteStream(output, { mode: 0o600 })));
    else child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    if (input) pending.push(pipeline(createReadStream(input), child.stdin).catch(() => undefined)); // EPIPE : l'erreur vient de la commande
    else child.stdin.end();
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(new Error(error.code === 'ENOENT' ? `${command} introuvable : installez-le ou lancez la commande dans le conteneur de l’application.` : error.message)));
    child.on('close', (code) => {
      void Promise.all(pending).then(() => {
        if (code === 0) resolve(stdout);
        else reject(Object.assign(new Error(`${path.basename(command)} a échoué (code ${code}) : ${stderr.trim().split('\n').slice(-4).join(' ') || 'sans message'}`), { stderr }));
      }, reject);
    });
  });
}

const works = (command: string, args = ['--version']) => exec({ command, args }).then(() => true, () => false);

/* ---------- gpg ---------- */

const GIT_GPG = 'C:\\Program Files\\Git\\usr\\bin\\gpg.exe';

async function resolveGpg(): Promise<{ command: string; msys: boolean }> {
  if (process.platform === 'win32' && existsSync(GIT_GPG)) return { command: GIT_GPG, msys: true };
  return { command: 'gpg', msys: false };
}

async function decrypt(file: string, passphrase: string, outFile: string): Promise<void> {
  const gpg = await resolveGpg();
  const home = await mkdtemp(path.join(tmpdir(), 'rsa-gpg-'));
  const local = (p: string) => (gpg.msys ? msysPath(p) : p);
  try {
    await chmod(home, 0o700);
    const passFile = path.join(home, 'passphrase');
    await writeFile(passFile, passphrase, { mode: 0o600 });
    // Données par l'entrée et la sortie standard : aucun chemin à convertir pour gpg.
    await exec({
      command: gpg.command,
      args: ['--batch', '--yes', '--no-tty', '--quiet', '--homedir', local(home), '--pinentry-mode', 'loopback', '--passphrase-file', local(passFile), '--decrypt'],
      input: file, output: outFile,
    });
  } catch (error) {
    await rm(outFile, { force: true });
    const stderr = (error as { stderr?: string }).stderr ?? '';
    if (/bad session key|decryption failed|bad passphrase|wrong passphrase/i.test(stderr)) throw new Error('Phrase de chiffrement incorrecte pour ce fichier.');
    if (/no valid OpenPGP data|unknown packet/i.test(stderr)) throw new Error('Ce fichier n’est pas une sauvegarde chiffrée (.gpg).');
    throw error;
  } finally {
    await exec({ command: gpg.command.replace(/gpg(\.exe)?$/, 'gpgconf$1'), args: ['--homedir', local(home), '--kill', 'gpg-agent'] }).catch(() => undefined);
    await rm(home, { recursive: true, force: true });
  }
}

/* ---------- pg_restore ---------- */

function pgEnv(databaseUrl: string, docker: boolean): Record<string, string> {
  const url = new URL(databaseUrl);
  const sslmode = url.searchParams.get('sslmode');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return {
    PGHOST: docker ? dockerHost(host) : host, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
  };
}

const PG_IMAGE = 'postgres:16-alpine';
let pgRestoreMode: Promise<'native' | 'docker'> | null = null;

/** pg_restore installé, sinon celui de l'image postgres:16 via Docker (poste de développement). */
function resolvePgRestore(): Promise<'native' | 'docker'> {
  pgRestoreMode ??= (async () => {
    if (await works('pg_restore')) return 'native';
    if (await works('docker', ['version', '--format', '{{.Server.Version}}'])) return 'docker';
    throw new Error('pg_restore introuvable : installez le client PostgreSQL 16, démarrez Docker, ou lancez la commande dans le conteneur de l’application.');
  })();
  return pgRestoreMode;
}

/** pg_restore, le fichier étant lu sur l'entrée standard (aucun chemin à partager avec un conteneur). */
async function pgRestore(args: string[], file: string, databaseUrl?: string): Promise<string> {
  const mode = await resolvePgRestore();
  const env = databaseUrl ? pgEnv(databaseUrl, mode === 'docker') : {};
  if (mode === 'native') return exec({ command: 'pg_restore', args, env, input: file });
  // Variables transmises par nom (-e NOM) : le mot de passe n'apparaît pas dans la liste des processus.
  const forward = Object.keys(env).flatMap((name) => ['-e', name]);
  return exec({ command: 'docker', args: ['run', '--rm', '-i', '--add-host=host.docker.internal:host-gateway', ...forward, PG_IMAGE, 'pg_restore', ...args], env, input: file });
}

export const systemRestoreTools: RestoreTools = {
  decrypt,
  inspectDump: async (file) => {
    const list = await pgRestore(['--list'], file).catch((error: Error) => {
      throw new Error(`Copie de base illisible : ${error.message}`);
    });
    return list.split('\n').filter((line) => line && !line.startsWith(';')).length;
  },
  restoreDump: async (file, databaseUrl) => {
    await pgRestore(['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', decodeURIComponent(new URL(databaseUrl).pathname.slice(1))], file, databaseUrl);
  },
  extract: async (archive, dir) => {
    await exec({ command: 'tar', args: ['-C', dir, '-xf', archive] });
  },
};
