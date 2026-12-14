import 'server-only';
import { and, asc, count, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { mediaAssets } from '@/modules/media/infra/schema';
import { publicMediaUrl } from '@/modules/media';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { uniqueSlug } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { cleanHtml } from '@/platform/html';
import { can, requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { banners, contentPages, contentVersions, faqItems } from '../infra/schema';

export type ContentKind = 'page' | 'article';
export type ContentStatus = 'draft' | 'published' | 'archived';
export const CONTENT_STATUSES: Record<ContentStatus, string> = { draft: 'Brouillon', published: 'Publié', archived: 'Archivé' };

/** Adresses déjà utilisées par l'application : une page ne peut pas les masquer. */
const RESERVED = new Set([
  'admin', 'api', 'boutique', 'categories', 'produits', 'panier', 'vehicule', 'compte', 'connexion', 'inscription', 'commande', 'suivi', 'garage',
  'conseils', 'faq', 'contact', 'demande-piece', 'securite', 'verification', 'reinitialiser', 'mot-de-passe-oublie', 'verifier-email', 'brand', 'media',
]);

const requireEditor = (actor: Actor) => {
  if (!can(actor, 'content.edit') && !can(actor, 'content.manage')) requirePermission(actor, 'content.edit');
};

export interface ContentInput {
  id: string | null; kind: ContentKind; title: string; slug: string | null; excerpt: string | null; body: string | null; topic: string | null;
  seoDescription: string | null; showInFooter: boolean; status: ContentStatus;
  /** `undefined` = image inchangée, `null` = retirer l'image. */
  coverMediaId?: string | null;
}

/**
 * Enregistre une page ou un article et en garde une version.
 * Un rédacteur (content.edit) ne travaille que sur des brouillons ; publier, modifier une page publiée ou archiver exige content.manage.
 */
export async function saveContent(actor: Actor, input: ContentInput): Promise<string> {
  requireEditor(actor);
  return getDb().transaction(async (tx) => {
    const [existing] = input.id ? await tx.select().from(contentPages).where(eq(contentPages.id, input.id)).for('update') : [];
    if (input.id && !existing) throw new AppError('NOT_FOUND', 'Contenu introuvable.');
    if (input.status !== 'draft' || existing?.status === 'published') requirePermission(actor, 'content.manage');
    const kind = existing?.kind ?? input.kind;
    const slug = await uniqueSlug(tx, contentPages, input.slug || input.title, input.id);
    if (kind === 'page' && RESERVED.has(slug)) {
      throw new AppError('VALIDATION_FAILED', 'Cette adresse est réservée par le site.', { fieldErrors: { slug: 'Adresse réservée, choisissez-en une autre' } });
    }
    const body = cleanHtml(input.body) ?? '';
    const values = {
      kind, slug, title: input.title, excerpt: input.excerpt, body, topic: kind === 'article' ? input.topic : null, seoDescription: input.seoDescription,
      showInFooter: kind === 'page' && input.showInFooter, status: input.status,
      publishedAt: input.status === 'published' ? (existing?.publishedAt ?? new Date()) : (existing?.publishedAt ?? null),
      ...(input.coverMediaId !== undefined ? { coverMediaId: input.coverMediaId } : {}),
    };
    const [row] = existing
      ? await tx.update(contentPages).set(values).where(eq(contentPages.id, existing.id)).returning({ id: contentPages.id })
      : await tx.insert(contentPages).values(values).returning({ id: contentPages.id });
    await tx.insert(contentVersions).values({ pageId: row!.id, title: input.title, excerpt: input.excerpt, body, authorId: actor.userId });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: existing ? 'content.updated' : 'content.created', entityType: 'content_page', entityId: row!.id,
      before: existing ? { slug: existing.slug, status: existing.status } : undefined, after: { slug, status: input.status },
    });
    return row!.id;
  });
}

export async function listContent(actor: Actor, kind: ContentKind) {
  requireEditor(actor);
  return getDb().select({
    id: contentPages.id, title: contentPages.title, slug: contentPages.slug, status: contentPages.status, topic: contentPages.topic,
    showInFooter: contentPages.showInFooter, updatedAt: contentPages.updatedAt, publishedAt: contentPages.publishedAt,
  }).from(contentPages).where(eq(contentPages.kind, kind)).orderBy(desc(contentPages.updatedAt));
}

export async function getContentForEdit(actor: Actor, id: string) {
  requireEditor(actor);
  const db = getDb();
  const [page] = await db.select({ page: contentPages, coverKey: mediaAssets.objectKey }).from(contentPages)
    .leftJoin(mediaAssets, eq(mediaAssets.id, contentPages.coverMediaId)).where(eq(contentPages.id, id));
  if (!page) return null;
  const versions = await db.select({ id: contentVersions.id, title: contentVersions.title, createdAt: contentVersions.createdAt, author: users.name })
    .from(contentVersions).leftJoin(users, eq(users.id, contentVersions.authorId))
    .where(eq(contentVersions.pageId, id)).orderBy(desc(contentVersions.createdAt)).limit(20);
  return { ...page.page, coverUrl: publicMediaUrl(page.coverKey), versions };
}

/** Restaure le texte d'une version (le statut de publication ne change pas). */
export async function restoreContentVersion(actor: Actor, versionId: string): Promise<string> {
  const [version] = await getDb().select().from(contentVersions).where(eq(contentVersions.id, versionId));
  if (!version) throw new AppError('NOT_FOUND', 'Version introuvable.');
  const [page] = await getDb().select().from(contentPages).where(eq(contentPages.id, version.pageId));
  return saveContent(actor, {
    id: page!.id, kind: page!.kind, title: version.title, slug: page!.slug, excerpt: version.excerpt, body: version.body, topic: page!.topic,
    seoDescription: page!.seoDescription, showInFooter: page!.showInFooter, status: page!.status,
  });
}

/* ---------- Lecture publique ---------- */

const published = (kind: ContentKind) => and(eq(contentPages.kind, kind), eq(contentPages.status, 'published'));

export async function getPublishedContent(kind: ContentKind, slug: string) {
  const [row] = await getDb().select({ page: contentPages, coverKey: mediaAssets.objectKey }).from(contentPages)
    .leftJoin(mediaAssets, eq(mediaAssets.id, contentPages.coverMediaId)).where(and(published(kind), eq(contentPages.slug, slug)));
  return row ? { ...row.page, coverUrl: publicMediaUrl(row.coverKey) } : null;
}

export async function listArticles({ page = 1, pageSize = 12, topic }: { page?: number; pageSize?: number; topic?: string } = {}) {
  const where = and(published('article'), topic ? eq(contentPages.topic, topic) : undefined);
  const db = getDb();
  const [rows, [total], topics] = await Promise.all([
    db.select({ id: contentPages.id, slug: contentPages.slug, title: contentPages.title, excerpt: contentPages.excerpt, topic: contentPages.topic, publishedAt: contentPages.publishedAt, coverKey: mediaAssets.objectKey })
      .from(contentPages).leftJoin(mediaAssets, eq(mediaAssets.id, contentPages.coverMediaId)).where(where)
      .orderBy(desc(contentPages.publishedAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(contentPages).where(where),
    db.selectDistinct({ topic: contentPages.topic }).from(contentPages).where(published('article')).orderBy(asc(contentPages.topic)),
  ]);
  return {
    rows: rows.map(({ coverKey, ...r }) => ({ ...r, coverUrl: publicMediaUrl(coverKey) })),
    total: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize), topics: topics.flatMap((t) => (t.topic ? [t.topic] : [])),
  };
}

export const listFooterPages = () =>
  getDb().select({ slug: contentPages.slug, title: contentPages.title }).from(contentPages)
    .where(and(published('page'), eq(contentPages.showInFooter, true))).orderBy(asc(contentPages.title));

/* ---------- FAQ ---------- */

export async function listFaq({ includeHidden = false } = {}) {
  return getDb().select().from(faqItems).where(includeHidden ? undefined : eq(faqItems.isPublished, true))
    .orderBy(asc(faqItems.topic), asc(faqItems.position), asc(faqItems.question));
}

export async function saveFaq(actor: Actor, input: { id: string | null; question: string; answer: string; topic: string | null; position: number; isPublished: boolean }) {
  requirePermission(actor, 'content.manage');
  const values = { question: input.question, answer: cleanHtml(input.answer) ?? '', topic: input.topic, position: input.position, isPublished: input.isPublished };
  await getDb().transaction(async (tx) => {
    const [row] = input.id
      ? await tx.update(faqItems).set(values).where(eq(faqItems.id, input.id)).returning({ id: faqItems.id })
      : await tx.insert(faqItems).values(values).returning({ id: faqItems.id });
    if (!row) throw new AppError('NOT_FOUND', 'Question introuvable.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'faq.saved', entityType: 'faq_item', entityId: row.id, after: { question: input.question } });
  });
}

export async function deleteFaq(actor: Actor, id: string) {
  requirePermission(actor, 'content.manage');
  await getDb().transaction(async (tx) => {
    await tx.delete(faqItems).where(eq(faqItems.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'faq.deleted', entityType: 'faq_item', entityId: id });
  });
}

/* ---------- Bannières ---------- */

export interface BannerInput {
  id: string | null; title: string; text: string | null; ctaLabel: string | null; href: string | null; startsAt: Date | null; endsAt: Date | null;
  isActive: boolean; position: number; mediaId?: string | null;
}

export async function listBanners(actor: Actor) {
  requireEditor(actor);
  const rows = await getDb().select({ banner: banners, key: mediaAssets.objectKey }).from(banners).leftJoin(mediaAssets, eq(mediaAssets.id, banners.mediaId))
    .orderBy(asc(banners.position), desc(banners.createdAt));
  return rows.map((r) => ({ ...r.banner, imageUrl: publicMediaUrl(r.key) }));
}

export async function saveBanner(actor: Actor, { id, ...input }: BannerInput) {
  requirePermission(actor, 'content.manage');
  if (input.href && !/^\/(?!\/)/.test(input.href)) {
    throw new AppError('VALIDATION_FAILED', 'Le lien doit être une adresse du site, ex. /boutique?promo=1', { fieldErrors: { href: 'Adresse interne attendue (commence par /)' } });
  }
  if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt) {
    throw new AppError('VALIDATION_FAILED', 'La fin précède le début.', { fieldErrors: { endsAt: 'Antérieure au début' } });
  }
  await getDb().transaction(async (tx) => {
    const [row] = id
      ? await tx.update(banners).set(input).where(eq(banners.id, id)).returning({ id: banners.id })
      : await tx.insert(banners).values(input).returning({ id: banners.id });
    if (!row) throw new AppError('NOT_FOUND', 'Bannière introuvable.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'banner.saved', entityType: 'banner', entityId: row.id, after: { title: input.title, isActive: input.isActive } });
  });
}

export async function deleteBanner(actor: Actor, id: string) {
  requirePermission(actor, 'content.manage');
  await getDb().transaction(async (tx) => {
    await tx.delete(banners).where(eq(banners.id, id));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'banner.deleted', entityType: 'banner', entityId: id });
  });
}

/** Bannières actives et dans leur période de diffusion. */
export async function getActiveBanners(now = new Date()) {
  const rows = await getDb().select({ banner: banners, key: mediaAssets.objectKey }).from(banners).leftJoin(mediaAssets, eq(mediaAssets.id, banners.mediaId))
    .where(and(eq(banners.isActive, true), or(isNull(banners.startsAt), lte(banners.startsAt, now)), or(isNull(banners.endsAt), gt(banners.endsAt, now))))
    .orderBy(asc(banners.position)).limit(3);
  return rows.map((r) => ({ id: r.banner.id, title: r.banner.title, text: r.banner.text, ctaLabel: r.banner.ctaLabel, href: r.banner.href, imageUrl: publicMediaUrl(r.key) }));
}

/** Supprime une page ou un article et son historique de versions (la suppression est définitive). */
export async function deleteContent(actor: Actor, id: string): Promise<{ kind: ContentKind; message: string }> {
  requirePermission(actor, 'content.manage');
  return getDb().transaction(async (tx) => {
    const [row] = await tx.delete(contentPages).where(eq(contentPages.id, id)).returning();
    if (!row) throw new AppError('NOT_FOUND', 'Contenu introuvable.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'content.deleted', entityType: 'content_page', entityId: id, before: { kind: row.kind, slug: row.slug, title: row.title, status: row.status } });
    return { kind: row.kind, message: `${row.kind === 'article' ? 'Article' : 'Page'} « ${row.title} » supprimé${row.kind === 'page' ? 'e' : ''}.` };
  });
}
