import 'server-only';
import { and, count, desc, eq, gt, ilike, or } from 'drizzle-orm';
import { products } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { orderItems, orders } from '@/modules/sales/infra/schema';
import { recordAudit } from '@/platform/audit';
import { raiseAlert } from '@/platform/alerts';
import { getDb } from '@/platform/db/client';
import { contains } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { getSetting } from '@/platform/settings';
import { checkReview, publicName, ratingSummary, type ReviewInput, type ReviewStatus } from '../domain/reviews';
import { reviews } from '../infra/schema';

export const reviewsEnabled = async () => (await getSetting('reviews.enabled')) ?? true;

/** Dernier achat reçu (commande terminée, article non entièrement retourné) qui ouvre le droit à un avis. */
async function verifiedPurchase(customerId: string, productId: string): Promise<string | null> {
  const [row] = await getDb().select({ id: orderItems.id }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orders.customerId, customerId), eq(orders.status, 'completed'), eq(orderItems.productId, productId), gt(orderItems.quantity, orderItems.qtyReturned)))
    .orderBy(desc(orders.completedAt)).limit(1);
  return row?.id ?? null;
}

/**
 * Ce que voit un client sur la fiche produit : peut-il donner son avis, et son avis existant (avec son statut).
 * `null` : avis désactivés ou visiteur non connecté.
 */
export async function myReviewState(customerId: string | null, productId: string) {
  if (!customerId || !(await reviewsEnabled())) return null;
  const [existing] = await getDb().select().from(reviews).where(and(eq(reviews.customerId, customerId), eq(reviews.productId, productId)));
  const eligible = !!existing || !!(await verifiedPurchase(customerId, productId));
  return { eligible, review: existing ?? null };
}

/** Dépôt ou modification de l'avis du client : il repasse en modération à chaque modification. */
export async function submitReview(customerId: string, productId: string, input: ReviewInput): Promise<void> {
  if (!(await reviewsEnabled())) throw new AppError('PRECONDITION_FAILED', 'Les avis ne sont pas ouverts.');
  const problem = checkReview(input);
  if (problem) throw new AppError('VALIDATION_FAILED', problem);
  const [product] = await getDb().select({ id: products.id, name: products.name }).from(products).where(and(eq(products.id, productId), eq(products.status, 'published')));
  if (!product) throw new AppError('NOT_FOUND', 'Produit introuvable.');
  const orderItemId = await verifiedPurchase(customerId, productId);
  if (!orderItemId) throw new AppError('FORBIDDEN', 'Seuls les clients ayant reçu cet article peuvent donner leur avis.');

  const values = { rating: input.rating, title: input.title?.trim() || null, body: input.body.trim(), orderItemId, status: 'pending' as const, moderatedBy: null, moderatedAt: null, rejectionReason: null };
  await getDb().transaction(async (tx) => {
    await tx.insert(reviews).values({ customerId, productId, ...values })
      .onConflictDoUpdate({ target: [reviews.customerId, reviews.productId], set: { ...values, updatedAt: new Date() } });
    await raiseAlert(tx, {
      kind: 'review', permission: 'content.manage', url: '/admin/avis',
      title: `Avis à modérer · ${values.rating}/5`, body: product.name,
    });
  });
}

/** Avis publiés d'un produit et leur synthèse (fiche produit, données structurées). */
export async function listProductReviews(productId: string, limit = 30) {
  if (!(await reviewsEnabled())) return null;
  const db = getDb();
  const published = and(eq(reviews.productId, productId), eq(reviews.status, 'approved'));
  const [ratings, rows] = await Promise.all([
    db.select({ rating: reviews.rating }).from(reviews).where(published),
    db.select({ id: reviews.id, rating: reviews.rating, title: reviews.title, body: reviews.body, createdAt: reviews.createdAt, name: customers.name, anonymizedAt: customers.anonymizedAt })
      .from(reviews).innerJoin(customers, eq(customers.id, reviews.customerId)).where(published).orderBy(desc(reviews.createdAt)).limit(limit),
  ]);
  return {
    summary: ratingSummary(ratings.map((r) => r.rating)),
    items: rows.map(({ name, anonymizedAt, ...r }) => ({ ...r, author: publicName(name, !!anonymizedAt) })),
  };
}

export const REVIEW_VIEWS = { a_moderer: 'À modérer', publies: 'Publiés', refuses: 'Refusés', tous: 'Tous' } as const;
export type ReviewView = keyof typeof REVIEW_VIEWS;
const VIEW: Record<ReviewView, ReviewStatus | null> = { a_moderer: 'pending', publies: 'approved', refuses: 'rejected', tous: null };

export async function listReviews(actor: Actor, { view = 'a_moderer', q }: { view?: ReviewView; q?: string } = {}) {
  requirePermission(actor, 'content.manage');
  const term = q?.trim();
  const status = VIEW[view];
  return getDb().select({
    id: reviews.id, rating: reviews.rating, title: reviews.title, body: reviews.body, status: reviews.status, createdAt: reviews.createdAt,
    rejectionReason: reviews.rejectionReason, moderatedAt: reviews.moderatedAt,
    productId: products.id, productName: products.name, productSlug: products.slug, customerId: customers.id, customerName: customers.name,
  }).from(reviews).innerJoin(products, eq(products.id, reviews.productId)).innerJoin(customers, eq(customers.id, reviews.customerId))
    .where(and(status ? eq(reviews.status, status) : undefined, term ? or(ilike(products.name, contains(term)), ilike(customers.name, contains(term)), ilike(reviews.body, contains(term))) : undefined))
    // À modérer : les plus anciens d'abord (file d'attente) ; ailleurs, les plus récents.
    .orderBy(view === 'a_moderer' ? reviews.createdAt : desc(reviews.createdAt)).limit(100);
}

export async function countPendingReviews(): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(reviews).where(eq(reviews.status, 'pending'));
  return row?.n ?? 0;
}

/** Publication ou refus motivé (le motif est montré au client sur la fiche produit). */
export async function moderateReview(actor: Actor, id: string, decision: 'approved' | 'rejected', reason: string | null): Promise<void> {
  requirePermission(actor, 'content.manage');
  if (decision === 'rejected' && !reason?.trim()) throw new AppError('VALIDATION_FAILED', 'Indiquez pourquoi l’avis est refusé.', { fieldErrors: { reason: 'Motif obligatoire' } });
  await getDb().transaction(async (tx) => {
    const [review] = await tx.select().from(reviews).where(eq(reviews.id, id)).for('update');
    if (!review) throw new AppError('NOT_FOUND', 'Avis introuvable.');
    if (review.status === decision) return;
    await tx.update(reviews).set({
      status: decision, moderatedBy: actor.userId, moderatedAt: new Date(), rejectionReason: decision === 'rejected' ? reason!.trim() : null, updatedAt: new Date(),
    }).where(eq(reviews.id, id));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: decision === 'approved' ? 'review.approved' : 'review.rejected', entityType: 'review', entityId: id,
      before: { status: review.status }, after: { status: decision }, reason: decision === 'rejected' ? reason!.trim() : undefined,
    });
  });
}
