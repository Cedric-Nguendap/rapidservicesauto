import 'server-only';
import { headers } from 'next/headers';

/** Adresse IP du client. Derrière Caddy, X-Real-IP est réécrit par le proxy et donc fiable. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'local';
}
