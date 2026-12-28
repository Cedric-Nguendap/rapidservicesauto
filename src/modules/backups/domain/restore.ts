/**
 * Règles pures de la restauration : options de la commande, choix des fichiers, noms des bases.
 * Commande : `pnpm backup:restore` (développement) ou `node dist/restore-backup.js` (image Docker).
 */

export interface RestoreArgs {
  /** Copie chiffrée de la base (`…-base-….dump.gpg`), ou null avec `latest`. */
  file: string | null;
  /** La copie la plus récente du dossier des sauvegardes (`--derniere`). */
  latest: boolean;
  /** Archive des fichiers à restaurer : chemin explicite, `auto` (celle de la même sauvegarde) ou `none`. */
  files: string | 'auto' | 'none';
  /** Pas de confirmation interactive (`--oui`). */
  yes: boolean;
  /** Supprime l'ancienne base après la bascule au lieu de la garder (`--supprimer-ancienne`). */
  dropPrevious: boolean;
  help: boolean;
}

export const RESTORE_USAGE = `Restauration complète d'une sauvegarde (base de données et fichiers du serveur).

  pnpm backup:restore -- <fichier>.dump.gpg     (développement)
  node dist/restore-backup.js <fichier>.dump.gpg (serveur, dans le conteneur web)

Options :
  --derniere              la sauvegarde la plus récente du dossier des sauvegardes
  --fichiers <archive>    archive des fichiers (…-fichiers-….tar.gpg) ; par défaut, celle de la même sauvegarde si elle existe
  --sans-fichiers         ne restaure que la base de données
  --supprimer-ancienne    supprime l'ancienne base après la bascule (par défaut elle est gardée, renommée)
  --oui                   ne demande pas de confirmation
  --aide                  affiche cette aide

Phrase de chiffrement : variable BACKUP_PASSPHRASE, sinon celle enregistrée dans Paramètres › Sauvegardes,
sinon elle est demandée.
Sans argument : liste les sauvegardes présentes sur le serveur.`;

export function parseRestoreArgs(argv: string[]): RestoreArgs {
  const args: RestoreArgs = { file: null, latest: false, files: 'auto', yes: false, dropPrevious: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    switch (arg) {
      case '--': break;
      case '--derniere': args.latest = true; break;
      case '--sans-fichiers': args.files = 'none'; break;
      case '--supprimer-ancienne': args.dropPrevious = true; break;
      case '--oui': args.yes = true; break;
      case '--aide': case '--help': case '-h': args.help = true; break;
      case '--fichiers': {
        const value = argv[++i];
        if (!value || value.startsWith('--')) throw new Error('--fichiers attend le chemin de l’archive (…-fichiers-….tar.gpg).');
        args.files = value;
        break;
      }
      default:
        if (arg.startsWith('--')) throw new Error(`Option inconnue : ${arg}. Voir --aide.`);
        if (args.file) throw new Error('Un seul fichier de sauvegarde à la fois.');
        args.file = arg;
    }
  }
  if (args.file && args.latest) throw new Error('Indiquez un fichier OU --derniere, pas les deux.');
  return args;
}

const BASE_FILE = /^(?<prefix>.+)-base-(?<stamp>\d{8}T\d{6}Z)\.dump\.gpg$/;

/** Archive des fichiers produite par la même sauvegarde que la copie de la base. */
export function companionFilesArchive(baseName: string): string | null {
  const match = BASE_FILE.exec(baseName);
  return match ? `${match.groups!.prefix}-fichiers-${match.groups!.stamp}.tar.gpg` : null;
}

/** Date de la sauvegarde, lue dans son nom (`…-base-20261228T013000Z.dump.gpg`). */
export function backupDate(baseName: string): Date | null {
  const stamp = BASE_FILE.exec(baseName)?.groups?.stamp;
  if (!stamp) return null;
  return new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);
}

/** Copies de la base, de la plus récente à la plus ancienne. */
export function databaseBackups(names: Iterable<string>): string[] {
  return [...names].filter((name) => BASE_FILE.test(name)).sort((a, b) => backupDate(b)!.getTime() - backupDate(a)!.getTime());
}

const stampOf = (now: Date) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '_').toLowerCase();

/**
 * Noms utilisés pendant la restauration : la base est d'abord restaurée à côté (`…_restauration`),
 * puis échangée avec l'actuelle, gardée sous `…_avant_<date>`. Limite PostgreSQL : 63 caractères.
 */
export function restoreDatabaseNames(live: string, now: Date): { staging: string; previous: string } {
  const suffixPrevious = `_avant_${stampOf(now)}`;
  const suffixStaging = '_restauration';
  return {
    staging: live.slice(0, 63 - suffixStaging.length) + suffixStaging,
    previous: live.slice(0, 63 - suffixPrevious.length) + suffixPrevious,
  };
}

/** pg_restore lancé dans un conteneur Docker : la base « locale » de l'hôte s'y appelle host.docker.internal. */
export const dockerHost = (host: string) => (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) ? 'host.docker.internal' : host);

/** Chemin compris par les outils MSYS (gpg de Git pour Windows) : C:\x\y → /c/x/y. */
export const msysPath = (file: string) => file.replace(/^([A-Za-z]):[\\/]/, (_m, drive: string) => `/${drive.toLowerCase()}/`).replace(/\\/g, '/');
