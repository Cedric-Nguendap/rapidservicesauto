import 'server-only';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { getEnv } from '@/platform/config/env';

/**
 * Outils système des sauvegardes, installés dans l'image Docker (docker/Dockerfile) :
 * pg_dump (même version majeure que la base), tar et gpg. Les fichiers produits se relisent sans
 * l'application : `gpg --decrypt` puis `pg_restore` (docs/deploiement-vps.md, « Restaurer »).
 */
export interface BackupTools {
  /** Copie de la base au format « custom » de pg_dump. */
  dumpDatabase(): Producer;
  /** Archive tar du dossier `entry` de `root`. */
  archive(root: string, entry: string): Producer;
  /** Chiffre `source` (OpenPGP symétrique AES-256) dans `outFile`. */
  encrypt(source: Readable, passphrase: string, outFile: string): Promise<void>;
  /** Versions disponibles (contrôle de la configuration). */
  versions(): Promise<{ pgDump: string | null; gpg: string | null }>;
}

/** Flux produit par une commande, et la fin de la commande (rejetée si elle échoue). */
export interface Producer {
  stream: Readable;
  done: Promise<void>;
}

function run(command: string, args: string[], env?: Record<string, string>): Producer & { stdin: NodeJS.WritableStream } {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-2000);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(new Error(error.code === 'ENOENT' ? `${command} introuvable sur le serveur (image Docker à jour ?)` : error.message)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} a échoué (code ${code}) : ${stderr.trim().split('\n').slice(-3).join(' ') || 'sans message'}`))));
  });
  // Lu tout de suite : Node jette la sortie d'une commande terminée avant qu'on ait commencé à la lire
  // (une petite archive tar finit avant que gpg soit prêt). Le tampon intermédiaire garde la contre-pression.
  return { stream: child.stdout.pipe(new PassThrough()), stdin: child.stdin, done };
}

/** Connexion de pg_dump par variables PG* : le mot de passe n'apparaît pas dans la liste des processus. */
function pgEnv(): Record<string, string> {
  const url = new URL(getEnv().DATABASE_URL);
  const sslmode = url.searchParams.get('sslmode');
  return {
    PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
  };
}

async function version(command: string): Promise<string | null> {
  const { stream, stdin, done } = run(command, ['--version']);
  stdin.end();
  let out = '';
  stream.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  return done.then(() => out.split('\n')[0]!.trim(), () => null);
}

export const systemTools: BackupTools = {
  dumpDatabase: () => {
    const { stream, stdin, done } = run('pg_dump', ['--format=custom', '--no-owner', '--no-privileges'], pgEnv());
    stdin.end();
    return { stream, done };
  },
  archive: (root, entry) => {
    const { stream, stdin, done } = run('tar', ['-C', root, '-cf', '-', entry]);
    stdin.end();
    return { stream, done };
  },
  encrypt: async (source, passphrase, outFile) => {
    // Dossier gpg et phrase dans un répertoire temporaire privé, effacé ensuite.
    const home = await mkdtemp(path.join(tmpdir(), 'rsa-gpg-'));
    try {
      await chmod(home, 0o700);
      const passFile = path.join(home, 'passphrase');
      await writeFile(passFile, passphrase, { mode: 0o600 });
      const { stream, stdin, done } = run('gpg', [
        '--batch', '--yes', '--no-tty', '--quiet', '--homedir', home, '--pinentry-mode', 'loopback', '--passphrase-file', passFile,
        // Base et archive déjà compressées (format custom, images WebP, PDF) : pas de recompression.
        '--symmetric', '--cipher-algo', 'AES256', '--compress-algo', 'none', '--output', outFile,
      ]);
      stream.resume();
      const fed = new Promise<void>((resolve, reject) => {
        source.on('error', reject);
        stdin.on('error', reject);
        stdin.on('finish', resolve);
        source.pipe(stdin);
      });
      await Promise.all([fed, done]);
    } finally {
      // gpg démarre un agent propre à ce dossier : on l'arrête pour ne laisser aucun processus derrière soi.
      const kill = run('gpgconf', ['--homedir', home, '--kill', 'gpg-agent']);
      kill.stdin.end();
      kill.stream.resume();
      await kill.done.catch(() => undefined);
      await rm(home, { recursive: true, force: true });
    }
  },
  versions: async () => ({ pgDump: await version('pg_dump'), gpg: await version('gpg') }),
};
