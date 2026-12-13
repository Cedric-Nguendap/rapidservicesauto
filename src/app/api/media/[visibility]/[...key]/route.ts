import { getStorage, isSafeKey, readLocalFile, validPrivateLink } from '@/integrations/storage';

const TYPES: Record<string, string> = { webp: 'image/webp', pdf: 'application/pdf' };

/**
 * Fichiers envoyés : servis depuis le disque du serveur s'ils y sont ; sinon (stockage Google Cloud)
 * les fichiers publics sont redirigés vers leur adresse Google. Les fichiers privés exigent un lien signé.
 */
export async function GET(request: Request, { params }: { params: Promise<{ visibility: string; key: string[] }> }) {
  const { visibility, key: parts } = await params;
  const key = parts.join('/');
  if ((visibility !== 'public' && visibility !== 'private') || !isSafeKey(key)) return new Response('Introuvable', { status: 404 });
  if (visibility === 'private') {
    const query = new URL(request.url).searchParams;
    if (!validPrivateLink(key, query.get('e'), query.get('s'))) return new Response('Lien expiré', { status: 403 });
  }
  const body = await readLocalFile(visibility, key);
  if (body) {
    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': TYPES[key.split('.').pop()!] ?? 'application/octet-stream',
        'Cache-Control': visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, no-store',
      },
    });
  }
  const storage = await getStorage();
  if (visibility === 'public' && storage.code === 'gcs') {
    return new Response(null, { status: 301, headers: { Location: storage.publicUrl(key), 'Cache-Control': 'public, max-age=86400' } });
  }
  return new Response('Introuvable', { status: 404 });
}
