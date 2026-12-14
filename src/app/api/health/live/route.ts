/**
 * Sonde de vivacité : le processus web répond. Utilisée par le healthcheck Docker et le script de déploiement.
 * Volontairement sans accès à la base (un incident base ne doit pas faire redémarrer le web en boucle).
 */
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
