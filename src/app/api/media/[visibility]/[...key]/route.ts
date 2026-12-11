import { readLocalMedia } from '@/integrations/storage';

/** Sert les images du pilote local en développement. En production, GCS les sert directement (404 ici). */
export async function GET(request: Request, { params }: { params: Promise<{ visibility: string; key: string[] }> }) {
  const { visibility, key } = await params;
  const query = new URL(request.url).searchParams;
  const body = await readLocalMedia(visibility, key.join('/'), query.get('e'), query.get('s'));
  if (!body) return new Response('Introuvable', { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': visibility === 'public' ? 'public, max-age=3600' : 'private, no-store' },
  });
}
