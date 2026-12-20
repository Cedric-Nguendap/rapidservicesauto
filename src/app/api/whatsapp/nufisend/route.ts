import { handleWhatsAppWebhook } from '@/modules/notifications';

const MAX_BYTES = 256 * 1024;

/** Retours de NufiSend (livraison, lecture, échec, modèle approuvé). La signature porte sur le corps brut. */
export async function POST(request: Request): Promise<Response> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) return Response.json({ error: 'Corps trop grand' }, { status: 413 });
  const result = await handleWhatsAppWebhook(await request.text(), request.headers.get('x-nufisend-signature'));
  if (result === 'unauthorized') return Response.json({ error: 'Signature invalide' }, { status: 401 });
  if (result === 'invalid') return Response.json({ error: 'Corps invalide' }, { status: 400 });
  return Response.json({ received: true });
}
