import { NextResponse, type NextRequest } from 'next/server';

/**
 * Refuse toute requête qui n'est pas passée par le reverse proxy. Sous Docker Swarm, le port publié de l'application
 * est joignable depuis Internet (le pare-feu de l'hôte est contourné) : sans ce contrôle, on pourrait
 * contourner HTTPS et choisir son adresse IP (en-tête X-Real-IP), donc les limitations de tentatives.
 * Le proxy (Nginx Proxy Manager) ajoute l'en-tête `X-RSA-Proxy` (docker/proxy/nginx-proxy-manager.conf).
 * Sans PROXY_SHARED_SECRET (développement, tests), rien n'est contrôlé.
 */
export function proxy(request: NextRequest) {
  const secret = process.env.PROXY_SHARED_SECRET;
  if (secret && !sameSecret(request.headers.get('x-rsa-proxy'), secret)) {
    return new NextResponse('Accès direct refusé.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  return NextResponse.next();
}

/** Comparaison en temps constant (la durée ne révèle pas le nombre de caractères corrects). */
function sameSecret(received: string | null, expected: string): boolean {
  if (!received || received.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= received.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// Sonde de vie du conteneur (healthcheck Docker, appelée en local) : seule exception.
export const config = { matcher: ['/((?!api/health/live$).*)'] };
