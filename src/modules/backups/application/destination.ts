import 'server-only';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Storage } from '@google-cloud/storage';
import type { StorageConfig } from '@/platform/integrations';

/**
 * Compartiment Google Cloud des sauvegardes. Le compte de service n'a besoin que du rôle
 * « Créateur des objets Storage » sur ce compartiment : il écrit sans pouvoir lire ni effacer, donc un
 * serveur compromis ne peut pas détruire les sauvegardes. Rien n'est jamais remplacé (création seule).
 */
export interface OffsiteStore {
  readonly label: string;
  /** Envoie un fichier du serveur. */
  upload(localFile: string, key: string): Promise<void>;
  /** Écrit un flux s'il n'existe pas déjà ; false si l'objet existait. */
  putIfAbsent(key: string, body: Readable, contentType?: string): Promise<boolean>;
}

/** Compartiment de stockage des fichiers (photos, documents) à copier. */
export interface SourceBucket {
  readonly visibility: 'public' | 'private';
  list(): AsyncIterable<{ name: string; generation: string; size: number; contentType?: string }>;
  read(name: string): Readable;
}

type Credentials = Record<string, unknown> | null | undefined;

const alreadyExists = (error: unknown) => (error as { code?: number }).code === 412;

export function gcsOffsite(input: { bucket: string; projectId?: string | null; credentials?: Credentials; keyFilename?: string }): OffsiteStore {
  const storage = new Storage({ projectId: input.projectId ?? undefined, credentials: input.credentials ?? undefined, keyFilename: input.keyFilename });
  const bucket = storage.bucket(input.bucket);
  return {
    label: `gs://${input.bucket}`,
    upload: async (localFile, key) => {
      await bucket.upload(localFile, {
        destination: key, resumable: true, contentType: 'application/pgp-encrypted',
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    },
    putIfAbsent: async (key, body, contentType) => {
      try {
        await pipeline(body, bucket.file(key).createWriteStream({ resumable: false, contentType, preconditionOpts: { ifGenerationMatch: 0 } }));
        return true;
      } catch (error) {
        if (alreadyExists(error)) return false;
        throw error;
      }
    },
  };
}

/** Fichiers de contrôle écrits par « Tester » (Paramètres › Intégrations) : jamais copiés. */
const SKIPPED = /^controle\//;

export function gcsSources(config: Extract<StorageConfig, { driver: 'gcs' }>): SourceBucket[] {
  const storage = new Storage({ projectId: config.projectId, credentials: config.credentials, keyFilename: config.keyFilename });
  return (['public', 'private'] as const).map((visibility) => {
    const bucket = storage.bucket(visibility === 'public' ? config.publicBucket : config.privateBucket);
    return {
      visibility,
      async *list() {
        let pageToken: string | undefined;
        do {
          const [files, next] = await bucket.getFiles({ autoPaginate: false, maxResults: 1000, pageToken });
          for (const file of files) {
            if (SKIPPED.test(file.name) || file.name.endsWith('/')) continue;
            yield { name: file.name, generation: String(file.metadata.generation ?? ''), size: Number(file.metadata.size ?? 0), contentType: file.metadata.contentType };
          }
          pageToken = (next as { pageToken?: string } | null)?.pageToken;
        } while (pageToken);
      },
      read: (name) => bucket.file(name).createReadStream(),
    };
  });
}
