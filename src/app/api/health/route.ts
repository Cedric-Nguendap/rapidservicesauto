import { getSystemHealth } from '@/platform/health';

/**
 * État détaillé : base de données et worker (dernier battement de cœur).
 * Ne révèle aucune information sensible (ni version, ni configuration).
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  const health = await getSystemHealth();
  return Response.json(health, {
    status: health.status === 'down' ? 503 : 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
