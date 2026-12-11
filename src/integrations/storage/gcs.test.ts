import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Env } from '@/platform/config/env';
import { createGcsProvider } from './index';

describe('stockage Google Cloud Storage', () => {
  it('signe les images privées et expose les images publiques sans appel réseau', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'rsa-')), 'key.json');
    writeFileSync(file, JSON.stringify({ type: 'service_account', project_id: 'p', client_email: 'test@p.iam.gserviceaccount.com', private_key: privateKey }));
    const storage = createGcsProvider({ GCS_PROJECT_ID: 'p', GCS_CREDENTIALS_FILE: file, GCS_PUBLIC_BUCKET: 'pub', GCS_PRIVATE_BUCKET: 'priv' } as Env);

    expect(storage.publicUrl('produits/a.webp')).toBe('https://storage.googleapis.com/pub/produits/a.webp');
    const url = new URL(await storage.signedUrl('interventions/b.webp', 600));
    expect(url.pathname).toBe('/priv/interventions/b.webp');
    expect(url.searchParams.get('X-Goog-Expires')).toBe('600');
    expect(url.searchParams.get('X-Goog-Signature')).toMatch(/^[0-9a-f]+$/);
  });
});
