import 'server-only';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import sharp, { type OutputInfo } from 'sharp';
import { getStorage, localProvider, localPublicUrl, storageOf } from '@/integrations/storage';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { mediaAssets } from './infra/schema';

export type MediaContext = 'produits' | 'categories' | 'bannieres' | 'articles' | 'prestations' | 'demandes' | 'vehicules' | 'rendez-vous' | 'interventions' | 'livraisons' | 'retours';
const PUBLIC: MediaContext[] = ['produits', 'categories', 'bannieres', 'articles', 'prestations'];
const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif']);
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 1600;

export interface Media {
  id: string;
  url: string;
  width: number;
  height: number;
}

/**
 * Valide, normalise et enregistre une image : le contenu réel est décodé (l'extension ne suffit pas),
 * les métadonnées (position GPS…) sont retirées, la taille est réduite et le format converti en WebP.
 */
export async function storeImage(file: File, context: MediaContext, ownerUserId: string | null = null): Promise<Media> {
  if (file.size > MAX_IMAGE_BYTES) throw new AppError('VALIDATION_FAILED', 'Image trop lourde (10 Mo maximum).');
  let output: { data: Buffer; info: OutputInfo };
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50_000_000 });
    const { format } = await image.metadata();
    if (!format || !FORMATS.has(format)) throw new Error('format');
    output = await image.rotate().resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new AppError('VALIDATION_FAILED', 'Image illisible. Formats acceptés : JPEG, PNG, WebP.');
  }
  const id = uuidv7();
  const visibility = PUBLIC.includes(context) ? 'public' : 'private';
  const objectKey = `${context}/${id}.webp`;
  await (await getStorage()).put(visibility, objectKey, output.data, 'image/webp');
  const row = { id, visibility, objectKey, context, width: output.info.width, height: output.info.height, sizeBytes: output.info.size, ownerUserId } as const;
  await getDb().insert(mediaAssets).values(row);
  return { id, url: await mediaUrl(row), width: row.width, height: row.height };
}

/** Enregistre les images non vides d'un champ de formulaire. */
export async function storeImages(files: unknown[], context: MediaContext, ownerUserId: string | null, max = 5): Promise<Media[]> {
  const images = files.filter((file): file is File => file instanceof File && file.size > 0);
  if (images.length > max) throw new AppError('VALIDATION_FAILED', `${max} photos maximum.`);
  const stored: Media[] = [];
  for (const image of images) stored.push(await storeImage(image, context, ownerUserId));
  return stored;
}

/** Adresse d'une image publique, servie par l'application quel que soit le stockage (voir /api/media). */
export const publicMediaUrl = (objectKey: string | null | undefined): string | null => (objectKey ? localPublicUrl(objectKey) : null);

const mediaUrl = async (asset: { visibility: 'public' | 'private'; objectKey: string }) =>
  asset.visibility === 'public' ? localPublicUrl(asset.objectKey) : (await storageOf('private', asset.objectKey)).signedUrl(asset.objectKey, 900);

/** Images par identifiant. L'appelant a déjà vérifié le droit d'accès à l'objet qui les contient. */
export async function getMedia(ids: (string | null | undefined)[]): Promise<Map<string, Media>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Map();
  const rows = await getDb().select().from(mediaAssets).where(and(inArray(mediaAssets.id, wanted), isNull(mediaAssets.deletedAt)));
  return new Map(await Promise.all(rows.map(async (r) => [r.id, { id: r.id, url: await mediaUrl(r), width: r.width, height: r.height }] as const)));
}

export async function deleteMedia(id: string, executor: Executor = getDb()): Promise<void> {
  const [row] = await executor.update(mediaAssets).set({ deletedAt: new Date() }).where(and(eq(mediaAssets.id, id), isNull(mediaAssets.deletedAt))).returning();
  if (row) {
    // Le fichier peut se trouver sur le serveur (envoyé avant Google Cloud) ou dans le stockage configuré.
    await localProvider.remove(row.visibility, row.objectKey);
    const storage = await getStorage();
    if (storage !== localProvider) await storage.remove(row.visibility, row.objectKey);
  }
}
