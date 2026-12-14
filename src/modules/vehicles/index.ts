import 'server-only';
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { deleteOrArchive, type RemovalOutcome } from '@/platform/db/removal';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { slugify } from '@/platform/validation';
import { vehicleEngines, vehicleMakes, vehicleModels } from './infra/schema';

export const FUELS = { petrol: 'Essence', diesel: 'Diesel', hybrid: 'Hybride', electric: 'Électrique', lpg: 'GPL', other: 'Autre' } as const;
export type Fuel = keyof typeof FUELS;

/** Véhicule choisi par le visiteur (cookie) ou issu de son garage. */
export interface VehicleSelection {
  makeId: string;
  modelId: string;
  year: number | null;
  engineId: string | null;
}
export interface DescribedVehicle extends VehicleSelection {
  label: string;
}

export const listMakes = () =>
  getDb().select({ id: vehicleMakes.id, name: vehicleMakes.name }).from(vehicleMakes).where(eq(vehicleMakes.isActive, true)).orderBy(asc(vehicleMakes.position), asc(vehicleMakes.name));

export const listModels = (makeId: string) =>
  getDb().select({ id: vehicleModels.id, name: vehicleModels.name }).from(vehicleModels)
    .where(and(eq(vehicleModels.makeId, makeId), eq(vehicleModels.isActive, true))).orderBy(asc(vehicleModels.name));

export async function listYears(modelId: string): Promise<number[]> {
  const [row] = await getDb()
    .select({ from: sql<number | null>`min(${vehicleEngines.yearFrom})`, to: sql<number | null>`max(coalesce(${vehicleEngines.yearTo}, extract(year from now())::int))` })
    .from(vehicleEngines).where(and(eq(vehicleEngines.modelId, modelId), eq(vehicleEngines.isActive, true)));
  if (!row?.from || !row.to) return [];
  return Array.from({ length: row.to - row.from + 1 }, (_, i) => row.to! - i);
}

export const listEngines = (modelId: string, year: number) =>
  getDb().select({ id: vehicleEngines.id, name: vehicleEngines.label }).from(vehicleEngines)
    .where(and(eq(vehicleEngines.modelId, modelId), eq(vehicleEngines.isActive, true), lte(vehicleEngines.yearFrom, year), or(isNull(vehicleEngines.yearTo), gte(vehicleEngines.yearTo, year))))
    .orderBy(asc(vehicleEngines.label));

/** Vérifie une sélection et renvoie son libellé ; `null` si elle ne correspond à rien. */
export async function describeVehicle(selection: VehicleSelection): Promise<DescribedVehicle | null> {
  const [row] = await getDb()
    .select({ make: vehicleMakes.name, model: vehicleModels.name, engine: vehicleEngines.label })
    .from(vehicleModels)
    .innerJoin(vehicleMakes, eq(vehicleMakes.id, vehicleModels.makeId))
    .leftJoin(vehicleEngines, and(eq(vehicleEngines.modelId, vehicleModels.id), selection.engineId ? eq(vehicleEngines.id, selection.engineId) : sql`false`))
    .where(and(eq(vehicleModels.id, selection.modelId), eq(vehicleMakes.id, selection.makeId)));
  if (!row) return null;
  return { ...selection, engineId: row.engine ? selection.engineId : null, label: [row.make, row.model, selection.year, row.engine].filter(Boolean).join(' ') };
}

/** Référentiel complet, pour l'administration et les formulaires de compatibilité. */
export async function getVehicleTree(actor: Actor) {
  requirePermission(actor, 'catalog.read');
  const db = getDb();
  const [makes, models, engines] = await Promise.all([
    db.select().from(vehicleMakes).orderBy(asc(vehicleMakes.position), asc(vehicleMakes.name)),
    db.select().from(vehicleModels).orderBy(asc(vehicleModels.name)),
    db.select().from(vehicleEngines).orderBy(asc(vehicleEngines.yearFrom), asc(vehicleEngines.label)),
  ]);
  return makes.map((make) => ({
    ...make,
    models: models.filter((m) => m.makeId === make.id).map((model) => ({ ...model, engines: engines.filter((e) => e.modelId === model.id) })),
  }));
}

export async function saveMake(actor: Actor, input: { id: string | null; name: string; isActive: boolean }) {
  requirePermission(actor, 'catalog.manage');
  await getDb().transaction(async (tx) => {
    const values = { name: input.name, slug: slugify(input.name), isActive: input.isActive };
    if (input.id) await tx.update(vehicleMakes).set(values).where(eq(vehicleMakes.id, input.id));
    else await ensureMake(tx, input.name);
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'vehicle_make.saved', entityType: 'vehicle_make', entityId: values.slug, after: input });
  });
}

export async function saveModel(actor: Actor, input: { id: string | null; makeId: string; name: string; isActive: boolean }) {
  requirePermission(actor, 'catalog.manage');
  if (input.id) {
    await getDb().update(vehicleModels).set({ name: input.name, slug: slugify(input.name), isActive: input.isActive }).where(eq(vehicleModels.id, input.id));
  } else await ensureModel(getDb(), input.makeId, input.name);
}

export interface EngineInput {
  id: string | null; modelId: string; label: string; yearFrom: number; yearTo: number | null;
  fuel: Fuel | null; displacementCc: number | null; engineCode: string | null; isActive: boolean;
}
export async function saveEngine(actor: Actor, { id, ...input }: EngineInput, executor: Executor = getDb()) {
  requirePermission(actor, 'catalog.manage');
  if (input.yearTo && input.yearTo < input.yearFrom) {
    throw new AppError('VALIDATION_FAILED', 'L’année de fin précède l’année de début.', { fieldErrors: { yearTo: 'Antérieure au début' } });
  }
  if (id) await executor.update(vehicleEngines).set(input).where(eq(vehicleEngines.id, id));
  else {
    await executor.insert(vehicleEngines).values(input)
      .onConflictDoUpdate({ target: [vehicleEngines.modelId, vehicleEngines.label, vehicleEngines.yearFrom], set: input });
  }
}

/** Trouve ou crée une marque (import). */
export async function ensureMake(executor: Executor, name: string): Promise<string> {
  const [row] = await executor.insert(vehicleMakes).values({ name, slug: slugify(name) })
    .onConflictDoUpdate({ target: vehicleMakes.slug, set: { updatedAt: new Date() } }).returning({ id: vehicleMakes.id });
  return row!.id;
}
export async function ensureModel(executor: Executor, makeId: string, name: string): Promise<string> {
  const [row] = await executor.insert(vehicleModels).values({ makeId, name, slug: slugify(name) })
    .onConflictDoUpdate({ target: [vehicleModels.makeId, vehicleModels.slug], set: { updatedAt: new Date() } }).returning({ id: vehicleModels.id });
  return row!.id;
}

/* ---------- Suppression ---------- */

export type VehicleLevel = 'make' | 'model' | 'engine';
const LEVEL_LABELS: Record<VehicleLevel, string> = { make: 'Marque', model: 'Modèle', engine: 'Motorisation' };

/**
 * Supprime une marque, un modèle ou une motorisation (et ce qu'ils contiennent) jamais utilisés :
 * ni compatibilité produit, ni véhicule client, ni rendez-vous. Sinon, l'élément est désactivé : il disparaît
 * du sélecteur de véhicule mais les fiches existantes restent intactes.
 */
export async function deleteVehicleEntry(actor: Actor, level: VehicleLevel, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'catalog.manage');
  return getDb().transaction(async (tx) => {
    const table = level === 'make' ? vehicleMakes : level === 'model' ? vehicleModels : vehicleEngines;
    const [row] = await tx.select().from(table).where(eq(table.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', `${LEVEL_LABELS[level]} introuvable.`);
    const name = 'name' in row ? row.name : row.label;
    const outcome = await deleteOrArchive(tx, async (sp) => {
      if (level === 'make') {
        const models = sp.select({ id: vehicleModels.id }).from(vehicleModels).where(eq(vehicleModels.makeId, id));
        await sp.delete(vehicleEngines).where(inArray(vehicleEngines.modelId, models));
        await sp.delete(vehicleModels).where(eq(vehicleModels.makeId, id));
        await sp.delete(vehicleMakes).where(eq(vehicleMakes.id, id));
      } else if (level === 'model') {
        await sp.delete(vehicleEngines).where(eq(vehicleEngines.modelId, id));
        await sp.delete(vehicleModels).where(eq(vehicleModels.id, id));
      } else await sp.delete(vehicleEngines).where(eq(vehicleEngines.id, id));
    }, async () => {
      await tx.update(table).set({ isActive: false }).where(eq(table.id, id));
    });
    await recordAudit(tx, { actor: toAuditActor(actor), action: `vehicle_${level}.${outcome}`, entityType: `vehicle_${level}`, entityId: id, before: { name } });
    return {
      outcome,
      message: outcome === 'deleted'
        ? `${LEVEL_LABELS[level]} « ${name} » supprimé${level === 'engine' ? 'e' : ''}.`
        : `${LEVEL_LABELS[level]} « ${name} » désactivé${level === 'engine' ? 'e' : ''} : des produits, véhicules clients ou rendez-vous y font référence.`,
    };
  });
}
