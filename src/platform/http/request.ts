import 'server-only';
import { headers } from 'next/headers';

/**
 * Adresse IP du client. En production, Apache réécrit X-Real-IP avec l'adresse réelle
 * (docker/apache/rsa.conf) : la valeur envoyée par le navigateur n'est jamais conservée.
 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'local';
}
