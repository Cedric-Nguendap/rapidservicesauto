import 'server-only';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';
import { getEnv } from '@/platform/config/env';
import { checkToken, deriveToken } from '@/platform/security/derive';

export type Visibility = 'public' | 'private';

/** Port de stockage d'images. Le métier ignore s'il s'agit de Google Cloud Storage ou du disque local. */
export interface StorageProvider {
  readonly code: string;
  put(visibility: Visibility, key: string, body: Buffer, contentType: string): Promise<void>;
  remove(visibility: Visibility, key: string): Promise<void>;
  publicUrl(key: string): string;
  /** URL temporaire d'un fichier privé. */
  signedUrl(key: string, seconds: number): Promise<string>;
}

export function createGcsProvider(env = getEnv()): StorageProvider {
  const storage = new Storage({ projectId: env.GCS_PROJECT_ID, keyFilename: env.GCS_CREDENTIALS_FILE });
  const bucket = (visibility: Visibility) => storage.bucket(visibility === 'public' ? env.GCS_PUBLIC_BUCKET! : env.GCS_PRIVATE_BUCKET!);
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
    publicUrl: (key) => `https://storage.googleapis.com/${env.GCS_PUBLIC_BUCKET}/${key}`,
    signedUrl: async (key, seconds) => {
      const [url] = await bucket('private').file(key).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + seconds * 1000 });
      return url;
    },
  };
}

const localPath = (visibility: string, key: string) => path.resolve(getEnv().FAKE_DATA_DIR, 'media', visibility, key);
const SAFE_KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.webp$/;

/** Pilote de développement : fichiers sur disque, servis par /api/media. Refusé en production par env.ts. */
const localProvider: StorageProvider = {
  code: 'fake',
  put: async (visibility, key, body) => {
    const file = localPath(visibility, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  },
  remove: async (visibility, key) => rm(localPath(visibility, key), { force: true }),
  publicUrl: (key) => `/api/media/public/${key}`,
  signedUrl: async (key, seconds) => {
    const expires = String(Math.ceil((Date.now() + seconds * 1000) / 60_000) * 60_000);
    return `/api/media/private/${key}?e=${expires}&s=${deriveToken('media', `${key}:${expires}`)}`;
  },
};

/** Lecture d'un fichier local (route de développement). `null` si absent, expiré ou non autorisé. */
export async function readLocalMedia(visibility: string, key: string, expires: string | null, signature: string | null): Promise<Buffer | null> {
  if (getEnv().STORAGE_DRIVER !== 'fake' || !SAFE_KEY.test(key)) return null;
  if (visibility === 'private') {
    if (!expires || Number(expires) < Date.now() || !checkToken('media', `${key}:${expires}`, signature)) return null;
  } else if (visibility !== 'public') return null;
  return readFile(localPath(visibility, key)).catch(() => null);
}

let cached: StorageProvider | undefined;
export function getStorage(): StorageProvider {
  cached ??= getEnv().STORAGE_DRIVER === 'gcs' ? createGcsProvider() : localProvider;
  return cached;
}
