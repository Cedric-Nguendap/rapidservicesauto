import 'server-only';
import { and, asc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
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
