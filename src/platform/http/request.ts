import 'server-only';
import { headers } from 'next/headers';

/**
 * Adresse IP du client. En production, le reverse proxy réécrit X-Real-IP avec l'adresse réelle
 * (docker/proxy/nginx-proxy-manager.conf) : la valeur envoyée par le navigateur n'est jamais conservée.
 * Les requêtes qui ne passent pas par le proxy sont refusées (src/proxy.ts).
 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'local';
}
