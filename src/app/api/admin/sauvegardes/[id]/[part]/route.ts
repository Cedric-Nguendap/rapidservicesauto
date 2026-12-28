import { Readable } from 'node:stream';
import { BACKUP_PARTS, openBackupFile, type BackupPart } from '@/modules/backups';
import { getActor } from '@/modules/identity/session';
import { toAppError } from '@/platform/errors';

const UUID = /^[0-9a-f-]{36}$/i;
const text = (message: string, status: number) => new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/**
 * Téléchargement d'une copie chiffrée : /api/admin/sauvegardes/{exécution}/base ou …/fichiers.
 * Réservé à ceux qui règlent les sauvegardes ; chaque téléchargement est inscrit au journal d'audit.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; part: string }> }) {
  const { id, part } = await params;
  if (!UUID.test(id) || !BACKUP_PARTS.includes(part as BackupPart)) return text('Sauvegarde introuvable.', 404);
  try {
    const file = await openBackupFile(await getActor(), id, part as BackupPart);
    return new Response(Readable.toWeb(file.stream) as ReadableStream, {
      headers: {
        'Content-Type': 'application/pgp-encrypted',
        'Content-Length': String(file.size),
        'Content-Disposition': `attachment; filename="${file.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (error) {
    const appError = toAppError(error);
    return text(appError.message, appError.httpStatus);
  }
}
