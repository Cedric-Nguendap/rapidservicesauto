import 'server-only';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { products } from '@/modules/catalog/infra/schema';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { favorites } from '../infra/schema';

/** Ajoute ou retire un favori ; renvoie le nouvel état. */
export async function toggleFavorite(customerId: string, productId: string): Promise<boolean> {
  const removed = await getDb().delete(favorites).where(and(eq(favorites.customerId, customerId), eq(favorites.productId, productId))).returning();
  if (removed.length) return false;
  const [product] = await getDb().select({ id: products.id }).from(products).where(and(eq(products.id, productId), eq(products.status, 'published')));
  if (!product) throw new AppError('NOT_FOUND', 'Produit introuvable.');
  await getDb().insert(favorites).values({ customerId, productId }).onConflictDoNothing();
  return true;
}

export async function listFavoriteProductIds(customerId: string): Promise<string[]> {
  const rows = await getDb().select({ id: favorites.productId }).from(favorites).innerJoin(products, eq(products.id, favorites.productId))
    .where(and(eq(favorites.customerId, customerId), eq(products.status, 'published'))).orderBy(desc(favorites.createdAt));
  return rows.map((r) => r.id);
}

export async function favoriteSet(customerId: string | null, productIds: string[]): Promise<Set<string>> {
  if (!customerId || !productIds.length) return new Set();
  const rows = await getDb().select({ id: favorites.productId }).from(favorites).where(and(eq(favorites.customerId, customerId), inArray(favorites.productId, productIds)));
  return new Set(rows.map((r) => r.id));
}
