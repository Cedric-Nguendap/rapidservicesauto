import 'server-only';
import { lt, sql } from 'drizzle-orm';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { rateLimits } from './schema';

/**
 * Limitation de débit partagée entre processus (stockée dans PostgreSQL).
 * Lève RATE_LIMITED au-delà de `limit` appels par fenêtre.
 */
export async function enforceRateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const [row] = await getDb()
    .insert(rateLimits)
    .values({ key, windowStart })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  if ((row?.count ?? 0) > limit) {
    throw new AppError('RATE_LIMITED', 'Trop de tentatives. Patientez quelques minutes puis réessayez.');
  }
}

export async function purgeRateLimits(): Promise<void> {
  await getDb().delete(rateLimits).where(lt(rateLimits.windowStart, new Date(Date.now() - 24 * 3600_000)));
}
