import 'server-only';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';
import { dataDir } from '@/platform/config/env';
import { getIntegration, type StorageConfig } from '@/platform/integrations';
import { checkToken, deriveToken } from '@/platform/security/derive';

export type Visibility = 'public' | 'private';

/** Port de stockage de fichiers. Le métier ignore s'il s'agit de Google Cloud Storage ou du disque du serveur. */
export interface StorageProvider {
  readonly code: 'gcs' | 'local';
  put(visibility: Visibility, key: string, body: Buffer, contentType: string): Promise<void>;
  remove(visibility: Visibility, key: string): Promise<void>;
  publicUrl(key: string): string;
  /** URL temporaire d'un fichier privé. */
  signedUrl(key: string, seconds: number): Promise<string>;
}

export function createGcsProvider(config: Extract<StorageConfig, { driver: 'gcs' }>): StorageProvider {
  const storage = new Storage({ projectId: config.projectId, credentials: config.credentials, keyFilename: config.keyFilename });
  const bucket = (visibility: Visibility) => storage.bucket(visibility === 'public' ? config.publicBucket : config.privateBucket);
  return {
    code: 'gcs',
    put: async (visibility, key, body, contentType) => {
      await bucket(visibility).file(key).save(body, {
        contentType,
        resumable: false,
        metadata: { cacheControl: visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=0' },
      });
    },
    remove: async (visibility, key) => {
      await bucket(visibility).file(key).delete({ ignoreNotFound: true });
    },
    publicUrl: (key) => `https://storage.googleapis.com/${config.publicBucket}/${key}`,
    signedUrl: async (key, seconds) => {
      const [url] = await bucket('private').file(key).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + seconds * 1000 });
      return url;
    },
  };
}

const SAFE_KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.(webp|pdf)$/;
const localPath = (visibility: string, key: string) => path.join(dataDir(), 'media', visibility, key);

/** Chemin servi par l'application pour un fichier public (redirige vers Google Cloud si besoin). */
export const localPublicUrl = (key: string) => `/api/media/public/${key}`;

function localSignedUrl(key: string, seconds: number): string {
  const expires = String(Math.ceil((Date.now() + seconds * 1000) / 60_000) * 60_000);
  return `/api/media/private/${key}?e=${expires}&s=${deriveToken('media', `${key}:${expires}`)}`;
}

/** Stockage sur le disque du serveur (dossier DATA_DIR/media), servi par /api/media. */
export const localProvider: StorageProvider = {
  code: 'local',
  put: async (visibility, key, body) => {
    const file = localPath(visibility, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  },
  remove: async (visibility, key) => rm(localPath(visibility, key), { force: true }),
  publicUrl: localPublicUrl,
  signedUrl: async (key, seconds) => localSignedUrl(key, seconds),
};

export const isLocalFile = (visibility: Visibility, key: string) => access(localPath(visibility, key)).then(() => true, () => false);

/** Vérifie la signature d'un lien privé. */
export const validPrivateLink = (key: string, expires: string | null, signature: string | null) =>
  !!expires && Number(expires) >= Date.now() && checkToken('media', `${key}:${expires}`, signature);

/** Lecture d'un fichier enregistré sur le serveur. `null` si absent ou chemin non autorisé. */
export async function readLocalFile(visibility: Visibility, key: string): Promise<Buffer | null> {
  if (!SAFE_KEY.test(key)) return null;
  return readFile(localPath(visibility, key)).catch(() => null);
}

export const isSafeKey = (key: string) => SAFE_KEY.test(key);

let cached: { signature: string; provider: StorageProvider } | undefined;

/** Stockage choisi dans le back-office (Paramètres › Intégrations) pour les NOUVEAUX fichiers. */
export async function getStorage(): Promise<StorageProvider> {
  const config = await getIntegration('storage');
  if (config.driver === 'local') return localProvider;
  const signature = JSON.stringify(config);
  if (cached?.signature !== signature) cached = { signature, provider: createGcsProvider(config) };
  return cached.provider;
}

/**
 * Stockage où se trouve un fichier existant : le disque du serveur s'il y est (fichiers envoyés avant
 * l'activation de Google Cloud), sinon le stockage configuré.
 */
export async function storageOf(visibility: Visibility, key: string): Promise<StorageProvider> {
  return (await isLocalFile(visibility, key)) ? localProvider : getStorage();
}
