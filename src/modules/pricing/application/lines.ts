import 'server-only';
import { eq, inArray } from 'drizzle-orm';
import { products, productVariants } from '@/modules/catalog/infra/schema';
import { publicMediaUrl } from '@/modules/media';
import { sql } from 'drizzle-orm';
import type { Executor } from '@/platform/db/client';
import { getDb } from '@/platform/db/client';
import { variantOffers } from '../infra/schema';

export interface PricedLine {
  variantId: string; productId: string; slug: string; name: string; label: string | null; sku: string; imageUrl: string | null; weightG: number | null;
  quantity: number; listPrice: bigint; unitPrice: bigint; lineTotal: bigint; promoted: boolean;
  availability: 'stock' | 'on_order' | 'preorder' | 'unavailable'; available: number;
  /** Raison pour laquelle la ligne ne peut pas être commandée telle quelle. */
  issue: 'unavailable' | 'insufficient' | null;
}

/** Prix serveur des lignes : la seule source est la vue variant_offers (§23-1). */
export async function priceLines(items: { variantId: string; quantity: number }[], executor: Executor = getDb()): Promise<PricedLine[]> {
  if (!items.length) return [];
  const rows = await executor
    .select({
      variantId: productVariants.id, productId: products.id, slug: products.slug, name: products.name, label: productVariants.label, sku: productVariants.sku,
      weightG: productVariants.weightG, availability: productVariants.availability, status: products.status, archivedAt: productVariants.archivedAt,
      listPrice: variantOffers.listPrice, unitPrice: variantOffers.finalPrice, available: variantOffers.available,
      imageKey: sql<string | null>`(select m.object_key from product_images i join media_assets m on m.id = i.media_id where i.product_id = "products"."id" order by i.position limit 1)`,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
    .where(inArray(productVariants.id, items.map((i) => i.variantId)));
  const byId = new Map(rows.map((r) => [r.variantId, r]));
  return items.flatMap(({ variantId, quantity }) => {
    const r = byId.get(variantId);
    if (!r) return [];
    const sellable = r.status === 'published' && !r.archivedAt && r.availability !== 'unavailable';
    const issue = !sellable ? 'unavailable' : r.availability === 'stock' && r.available < quantity ? 'insufficient' : null;
    return [{
      variantId, productId: r.productId, slug: r.slug, name: r.name, label: r.label, sku: r.sku, imageUrl: publicMediaUrl(r.imageKey), weightG: r.weightG,
      quantity, listPrice: r.listPrice, unitPrice: r.unitPrice, lineTotal: r.unitPrice * BigInt(quantity), promoted: r.unitPrice < r.listPrice,
      availability: r.availability, available: r.available, issue,
    }];
  });
}
