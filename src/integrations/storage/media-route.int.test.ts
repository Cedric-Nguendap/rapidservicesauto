import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/media/[visibility]/[...key]/route';
import { uuidv7 } from '@/platform/ids';
import { localProvider } from './index';

const call = (visibility: string, key: string, query = '') =>
  GET(new Request(`http://localhost/api/media/${visibility}/${key}${query}`), { params: Promise.resolve({ visibility, key: key.split('/') }) });

describe('fichiers stockés sur le serveur', () => {
  it('sert les fichiers publics, exige un lien signé pour les privés et refuse les chemins douteux', async () => {
    const key = `controle/${uuidv7()}.webp`;
    await localProvider.put('public', key, Buffer.from('image publique'), 'image/webp');
    await localProvider.put('private', key, Buffer.from('image privée'), 'image/webp');
    try {
      const pub = await call('public', key);
      expect(pub.status).toBe(200);
      expect(pub.headers.get('content-type')).toBe('image/webp');
      expect(await pub.text()).toBe('image publique');

      expect((await call('private', key)).status).toBe(403);
      const signed = new URL(await localProvider.signedUrl(key, 60), 'http://localhost');
      const priv = await call('private', key, signed.search);
      expect(priv.status).toBe(200);
      expect(priv.headers.get('cache-control')).toContain('no-store');
      expect((await call('private', key, signed.search.replace(/s=[^&]+/, 's=faux'))).status).toBe(403);

      expect((await call('public', '../../etc/passwd')).status).toBe(404);
      expect((await call('autre', key)).status).toBe(404);
      expect((await call('public', 'controle/absent.webp')).status).toBe(404); // Stockage « Serveur » : pas de redirection.
    } finally {
      await localProvider.remove('public', key);
      await localProvider.remove('private', key);
    }
  });
});
