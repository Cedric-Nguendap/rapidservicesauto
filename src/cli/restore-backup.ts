/**
 * Restauration complète d'une sauvegarde : la base de données est remplacée par la copie (base neuve,
 * mise au niveau du code, puis bascule), et les fichiers du serveur par l'archive de la même sauvegarde.
 * L'ancienne base et l'ancien dossier des fichiers sont gardés à côté, par sécurité.
 *
 * Développement : pnpm backup:restore -- <fichier>.dump.gpg | --derniere
 * Serveur       : node dist/restore-backup.js … (dans le conteneur web, worker arrêté : docs/deploiement-vps.md §5)
 */
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  applyRestore, backupDate, backupDir, companionFilesArchive, databaseBackups, formatBytes, getBackupConfig, parseRestoreArgs, prepareRestore,
  RESTORE_USAGE, storedBackupFiles, systemRestoreTools, type PreparedRestore,
} from '@/modules/backups';
import { dataDir, getEnv } from '@/platform/config/env';
import { closeDb } from '@/platform/db/client';

const say = (message = '') => process.stdout.write(`${message}\n`);
const exists = (file: string) => stat(file).then((s) => s.isFile(), () => false);
const dateText = (date: Date | null) => (date ? date.toLocaleString('fr-FR', { timeZone: 'Africa/Libreville', dateStyle: 'long', timeStyle: 'short' }) : 'date inconnue');

async function listBackups(dir: string) {
  const names = databaseBackups(await storedBackupFiles(dir));
  say(RESTORE_USAGE);
  say();
  if (!names.length) {
    say(`Aucune sauvegarde dans ${dir}.`);
    return;
  }
  say(`Sauvegardes présentes dans ${dir} :`);
  for (const name of names) {
    const archive = companionFilesArchive(name);
    const withFiles = archive && (await exists(path.join(dir, archive)));
    say(`  ${name}  (${formatBytes((await stat(path.join(dir, name))).size)}, ${dateText(backupDate(name))}${withFiles ? ', avec fichiers' : ''})`);
  }
}

/** Saisie sans écho (phrase de chiffrement). */
async function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Phrase de chiffrement requise : définissez BACKUP_PASSPHRASE ou lancez la commande dans un terminal interactif (docker exec -it).');
  process.stdout.write(question);
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (chars: string) => {
      for (const char of chars) {
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          stdin.setRawMode(false);
          reject(new Error('Annulé.'));
          return;
        }
        value = char === '\u007f' || char === '\b' ? value.slice(0, -1) : value + char;
      }
    };
    stdin.on('data', onData);
  });
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** Phrase de la variable, sinon celle enregistrée dans le back-office (base actuelle), sinon demandée. */
async function candidatePassphrases(): Promise<{ value: string; source: string }[]> {
  const fromEnv = process.env.BACKUP_PASSPHRASE;
  if (fromEnv) return [{ value: fromEnv, source: 'de la variable BACKUP_PASSPHRASE' }];
  try {
    const stored = (await getBackupConfig()).passphrase;
    if (stored) return [{ value: stored, source: 'des réglages du back-office' }];
  } catch {
    // Base vide ou illisible (nouveau serveur) : la phrase sera demandée.
  }
  return [];
}

async function decryptWithAnyPassphrase(databaseFile: string, filesArchive: string | null, workDir: string): Promise<PreparedRestore> {
  for (const candidate of await candidatePassphrases()) {
    try {
      say(`Déchiffrement avec la phrase ${candidate.source}…`);
      return await prepareRestore({ databaseFile, filesArchive, passphrase: candidate.value, workDir }, systemRestoreTools);
    } catch (error) {
      if (!/Phrase de chiffrement incorrecte/.test((error as Error).message)) throw error;
      say('Cette phrase ne convient pas à ce fichier (elle a pu changer depuis).');
    }
  }
  const typed = await askHidden('Phrase de chiffrement de la sauvegarde : ');
  say('Déchiffrement et vérification…');
  return prepareRestore({ databaseFile, filesArchive, passphrase: typed, workDir }, systemRestoreTools);
}

async function main() {
  const args = parseRestoreArgs(process.argv.slice(2));
  const dir = backupDir();
  if (args.help) return say(RESTORE_USAGE);
  if (!args.file && !args.latest) return listBackups(dir);

  // Fichiers à restaurer.
  let databaseFile: string;
  if (args.latest) {
    const [latest] = databaseBackups(await storedBackupFiles(dir));
    if (!latest) throw new Error(`Aucune sauvegarde dans ${dir}.`);
    databaseFile = path.join(dir, latest);
  } else {
    databaseFile = path.resolve(args.file!);
  }
  if (!(await exists(databaseFile))) throw new Error(`Fichier introuvable : ${databaseFile}`);
  let filesArchive: string | null = null;
  if (args.files === 'auto') {
    const companion = companionFilesArchive(path.basename(databaseFile));
    const candidate = companion && path.join(path.dirname(databaseFile), companion);
    filesArchive = candidate && (await exists(candidate)) ? candidate : null;
  } else if (args.files !== 'none') {
    filesArchive = path.resolve(args.files);
    if (!(await exists(filesArchive))) throw new Error(`Archive introuvable : ${filesArchive}`);
  }

  const env = getEnv();
  const target = new URL(env.DATABASE_URL);
  const live = decodeURIComponent(target.pathname.slice(1));
  say();
  say('Restauration complète');
  say(`  Sauvegarde : ${path.basename(databaseFile)} (${dateText(backupDate(path.basename(databaseFile)))})`);
  say(`  Fichiers   : ${filesArchive ? path.basename(filesArchive) : 'aucun (base seule)'}`);
  say(`  Base visée : ${live} sur ${target.hostname}:${target.port || '5432'} (environnement ${env.APP_ENV})`);
  say(`  Ancienne base : ${args.dropPrevious ? 'SUPPRIMÉE après la bascule' : 'gardée sous un autre nom'}`);
  say();

  const workDir = await mkdtemp(path.join(tmpdir(), 'rsa-restauration-'));
  try {
    // Déchiffrement et vérification d'abord : rien n'est modifié si la phrase ou le fichier ne va pas.
    const prepared = await decryptWithAnyPassphrase(databaseFile, filesArchive, workDir);
    say(`Copie valide : ${prepared.entries} éléments.`);
    await closeDb(); // nos propres connexions ne doivent pas gêner la bascule

    if (!args.yes) {
      say();
      say(`Toutes les données actuelles de « ${live} »${filesArchive ? ' et les fichiers du serveur' : ''} vont être remplacées par cette sauvegarde.`);
      say('Arrêtez d’abord le worker (docker service scale rsa_worker=0) pour qu’aucune tâche ne tourne pendant la bascule.');
      const answer = await ask(`Pour confirmer, tapez le nom de la base (${live}) : `);
      if (answer !== live) throw new Error('Confirmation incorrecte : rien n’a été modifié.');
    }

    const result = await applyRestore({
      databaseUrl: env.DATABASE_URL, prepared, dataRoot: dataDir(env),
      migrationsFolder: process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'drizzle'),
      dropPrevious: args.dropPrevious, log: (message) => say(message),
    }, systemRestoreTools);

    say();
    say('Restauration terminée.');
    if (result.previousDatabase) say(`  Ancienne base gardée : ${result.previousDatabase} (à supprimer quand tout est vérifié : DROP DATABASE "${result.previousDatabase}";)`);
    if (result.previousMedia) say(`  Anciens fichiers gardés : ${result.previousMedia}`);
    say('  Redémarrez l’application et le worker :');
    say('    serveur        : docker service update --force rsa_web, puis docker service scale rsa_worker=1');
    say('    développement  : relancer pnpm dev et pnpm worker');
    say('  Puis reconnectez-vous et lancez « Sauvegarder maintenant » dans Paramètres › Sauvegardes.');
    say('  Photos et documents sur Google Cloud : voir docs/deploiement-vps.md §5 (non concernés par cette commande).');
  } finally {
    await rm(workDir, { recursive: true, force: true }); // la copie déchiffrée ne reste jamais sur le disque
  }
}

main().then(
  async () => {
    await closeDb();
    process.exit(0);
  },
  async (error: unknown) => {
    process.stderr.write(`\nÉchec : ${(error as Error).message}\n`);
    await closeDb().catch(() => undefined);
    process.exit(1);
  },
);
