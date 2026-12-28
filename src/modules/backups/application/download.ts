import 'server-only';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { dataDir } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { backupRuns } from '../infra/schema';

/** Dossier des copies chiffrées sur le serveur (volume partagé entre le web et le worker). */
export const backupDir = () => path.join(dataDir(), 'backups');

export type BackupPart = 'base' | 'fichiers';
export const BACKUP_PARTS: readonly BackupPart[] = ['base', 'fichiers'];

/** Noms produits par les sauvegardes : jamais de dossier, toujours chiffrés. */
const FILE_NAME = /^[A-Za-z0-9._-]+\.gpg$/;

/** Copies encore présentes sur le serveur (les plus anciennes sont supprimées après la durée de conservation). */
export async function storedBackupFiles(dir = backupDir()): Promise<Set<string>> {
  try {
    return new Set((await readdir(dir)).filter((name) => FILE_NAME.test(name)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw error;
  }
}

export interface BackupDownload {
  filename: string;
  size: number;
  stream: Readable;
}

/**
 * Ouvre une copie chiffrée d'une sauvegarde réussie pour la télécharger depuis le back-office.
 * Le fichier reste chiffré : la phrase de chiffrement est nécessaire pour le relire.
 * Chaque téléchargement est inscrit au journal d'audit.
 */
export async function openBackupFile(actor: Actor, runId: string, part: BackupPart, dir = backupDir()): Promise<BackupDownload> {
  requirePermission(actor, 'settings.manage');
  const [run] = await getDb().select().from(backupRuns).where(eq(backupRuns.id, runId)).limit(1);
  if (!run || run.status !== 'succeeded') throw new AppError('NOT_FOUND', 'Sauvegarde introuvable.');
  const filename = part === 'base' ? run.databaseFile : run.filesFile;
  if (!filename || !FILE_NAME.test(filename)) throw new AppError('NOT_FOUND', 'Cette sauvegarde ne contient pas ce fichier.');
  const file = path.join(dir, filename);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    throw new AppError('NOT_FOUND', run.offsite
      ? 'Copie supprimée du serveur (durée de conservation dépassée). Elle reste disponible dans le compartiment Google Cloud.'
      : 'Copie supprimée du serveur (durée de conservation dépassée).');
  }
  await recordAudit(getDb(), {
    actor: toAuditActor(actor), action: 'backup.downloaded', entityType: 'backup', entityId: run.id,
    after: { file: filename, bytes: info.size },
  });
  return { filename, size: info.size, stream: createReadStream(file) };
}
