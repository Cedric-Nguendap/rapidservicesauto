import 'server-only';
import { asc, count, eq, sql } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { uniqueSlug } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { slugify } from '@/platform/validation';
import { categories, productBrands, products } from '../infra/schema';

const MAX_DEPTH = 3;

export interface CategoryNode {
  id: string; name: string; slug: string; parentId: string | null; icon: string | null; description: string | null; position: number; isActive: boolean;
  children: CategoryNode[];
}

export async function getCategoryTree({ includeInactive = false } = {}): Promise<CategoryNode[]> {
  const rows = await getDb().select().from(categories).where(includeInactive ? undefined : eq(categories.isActive, true)).orderBy(asc(categories.position), asc(categories.name));
  const nodes = new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, slug: r.slug, parentId: r.parentId, icon: r.icon, description: r.description, position: r.position, isActive: r.isActive, children: [] as CategoryNode[] }]));
  const roots: CategoryNode[] = [];
  for (const node of nodes.values()) {
    if (!node.parentId) roots.push(node);
    else nodes.get(node.parentId)?.children.push(node);
  }
  return roots;
}

/** Liste à plat avec indentation, pour les listes déroulantes. */
export async function getCategoryOptions(): Promise<{ value: string; label: string }[]> {
  const flatten = (nodes: CategoryNode[], depth: number): { value: string; label: string }[] =>
    nodes.flatMap((n) => [{ value: n.id, label: `${'— '.repeat(depth)}${n.name}` }, ...flatten(n.children, depth + 1)]);
  return flatten(await getCategoryTree({ includeInactive: true }), 0);
}

export async function saveCategory(
  actor: Actor,
  input: { id: string | null; parentId: string | null; name: string; icon: string | null; description: string | null; position: number; isActive: boolean },
) {
  requirePermission(actor, 'catalog.manage');
  await getDb().transaction(async (tx) => {
    const id = input.id ?? uuidv7();
    let path = [id];
    if (input.parentId) {
      const [parent] = await tx.select({ path: categories.path }).from(categories).where(eq(categories.id, input.parentId));
      if (!parent) throw new AppError('NOT_FOUND', 'Catégorie parente introuvable.');
      if (parent.path.includes(id)) throw new AppError('VALIDATION_FAILED', 'Une catégorie ne peut pas être placée sous elle-même.', { fieldErrors: { parentId: 'Choix impossible' } });
      path = [...parent.path, id];
    }
    const [previous] = input.id ? await tx.select({ path: categories.path }).from(categories).where(eq(categories.id, id)) : [];
    const descendants = previous ? await tx.select({ id: categories.id, path: categories.path }).from(categories).where(sql`${categories.path} @> array[${id}]::uuid[] and ${categories.id} <> ${id}`) : [];
    const deepest = Math.max(path.length, ...descendants.map((d) => path.length + d.path.length - previous!.path.length));
    if (deepest > MAX_DEPTH) throw new AppError('VALIDATION_FAILED', `${MAX_DEPTH} niveaux de catégories au maximum.`, { fieldErrors: { parentId: 'Trop de niveaux' } });

    const values = { parentId: input.parentId, path, name: input.name, icon: input.icon, description: input.description, position: input.position, isActive: input.isActive };
    if (input.id) {
      await tx.update(categories).set(values).where(eq(categories.id, id));
      for (const child of descendants) {
        await tx.update(categories).set({ path: [...path, ...child.path.slice(previous!.path.length)] }).where(eq(categories.id, child.id));
      }
    } else await tx.insert(categories).values({ id, slug: await uniqueSlug(tx, categories, input.name), ...values });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'category.saved', entityType: 'category', entityId: id, after: input });
  });
}

export async function listBrands({ includeInactive = false } = {}) {
  return getDb()
    .select({ id: productBrands.id, name: productBrands.name, slug: productBrands.slug, isActive: productBrands.isActive, products: count(products.id) })
    .from(productBrands).leftJoin(products, eq(products.brandId, productBrands.id))
    .where(includeInactive ? undefined : eq(productBrands.isActive, true)).groupBy(productBrands.id).orderBy(asc(productBrands.name));
}

export async function saveBrand(actor: Actor, input: { id: string | null; name: string; isActive: boolean }) {
  requirePermission(actor, 'catalog.manage');
  const db = getDb();
  if (input.id) await db.update(productBrands).set({ name: input.name, isActive: input.isActive }).where(eq(productBrands.id, input.id));
  else await ensureBrand(db, input.name);
}

export async function ensureBrand(executor: Executor, name: string): Promise<string> {
  const [row] = await executor.insert(productBrands).values({ name, slug: slugify(name) })
    .onConflictDoUpdate({ target: productBrands.slug, set: { updatedAt: new Date() } }).returning({ id: productBrands.id });
  return row!.id;
}
