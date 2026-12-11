import 'server-only';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { vehicleEngines, vehicleMakes, vehicleModels } from '@/modules/vehicles/infra/schema';
import { getDb } from '@/platform/db/client';
import { pgErrorCode } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { customerVehicles } from '../infra/schema';

export type Fuel = 'petrol' | 'diesel' | 'hybrid' | 'electric' | 'lpg' | 'other';

export interface CustomerVehicleInput {
  makeId: string | null; modelId: string | null; engineId: string | null; makeText: string | null; modelText: string | null; year: number | null;
  fuel: Fuel | null; registrationPlate: string | null; vin: string | null; nickname: string | null; mileage: number | null;
}

/** « gr-123 ab » → « GR123AB » : comparaison fiable des immatriculations. */
export const normalizePlate = (plate: string | null) => plate?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

const live = (customerId: string) => and(eq(customerVehicles.customerId, customerId), isNull(customerVehicles.archivedAt));

export async function listCustomerVehicles(customerId: string) {
  const rows = await getDb()
    .select({ vehicle: customerVehicles, make: vehicleMakes.name, model: vehicleModels.name, engine: vehicleEngines.label })
    .from(customerVehicles)
    .leftJoin(vehicleMakes, eq(vehicleMakes.id, customerVehicles.makeId))
    .leftJoin(vehicleModels, eq(vehicleModels.id, customerVehicles.modelId))
    .leftJoin(vehicleEngines, eq(vehicleEngines.id, customerVehicles.engineId))
    .where(live(customerId))
    .orderBy(asc(customerVehicles.createdAt));
  return rows.map(({ vehicle, make, model, engine }) => ({
    ...vehicle,
    label: [make ?? vehicle.makeText, model ?? vehicle.modelText, vehicle.year, engine].filter(Boolean).join(' '),
    /** Utilisable pour filtrer le catalogue (rattaché au référentiel). */
    selection: vehicle.makeId && vehicle.modelId ? { makeId: vehicle.makeId, modelId: vehicle.modelId, year: vehicle.year, engineId: vehicle.engineId } : null,
  }));
}

async function checkReferential(input: CustomerVehicleInput): Promise<CustomerVehicleInput> {
  if (!input.makeId) {
    if (!input.makeText || !input.modelText) {
      throw new AppError('VALIDATION_FAILED', 'Choisissez la marque et le modèle, ou saisissez-les.', { fieldErrors: { makeId: 'Marque et modèle obligatoires' } });
    }
    return { ...input, modelId: null, engineId: null };
  }
  if (!input.modelId) throw new AppError('VALIDATION_FAILED', 'Choisissez le modèle.', { fieldErrors: { modelId: 'Modèle obligatoire' } });
  const [model] = await getDb().select({ id: vehicleModels.id }).from(vehicleModels).where(and(eq(vehicleModels.id, input.modelId), eq(vehicleModels.makeId, input.makeId)));
  if (!model) throw new AppError('VALIDATION_FAILED', 'Ce modèle ne correspond pas à la marque.', { fieldErrors: { modelId: 'Modèle incohérent' } });
  if (input.engineId) {
    const [engine] = await getDb().select({ id: vehicleEngines.id }).from(vehicleEngines).where(and(eq(vehicleEngines.id, input.engineId), eq(vehicleEngines.modelId, input.modelId)));
    if (!engine) throw new AppError('VALIDATION_FAILED', 'Cette motorisation ne correspond pas au modèle.', { fieldErrors: { engineId: 'Motorisation incohérente' } });
  }
  return { ...input, makeText: null, modelText: null };
}

export async function saveCustomerVehicle(customerId: string, id: string | null, raw: CustomerVehicleInput): Promise<string> {
  const vin = raw.vin?.toUpperCase().replace(/\s/g, '') || null;
  if (vin && !VIN.test(vin)) throw new AppError('VALIDATION_FAILED', 'Le numéro de châssis (VIN) compte 17 caractères, sans I, O ni Q.', { fieldErrors: { vin: 'VIN invalide' } });
  const input = { ...(await checkReferential(raw)), vin, registrationPlate: normalizePlate(raw.registrationPlate) };
  try {
    if (id) {
      const [row] = await getDb().update(customerVehicles).set(input).where(and(live(customerId), eq(customerVehicles.id, id))).returning({ id: customerVehicles.id });
      if (!row) throw new AppError('NOT_FOUND', 'Véhicule introuvable.');
      return row.id;
    }
    const [row] = await getDb().insert(customerVehicles).values({ ...input, customerId }).returning({ id: customerVehicles.id });
    return row!.id;
  } catch (error) {
    if (pgErrorCode(error) === '23505') throw new AppError('CONFLICT', 'Un véhicule avec cette immatriculation est déjà enregistré.', { fieldErrors: { registrationPlate: 'Déjà enregistrée' } });
    throw error;
  }
}

export async function archiveCustomerVehicle(customerId: string, id: string): Promise<void> {
  const [row] = await getDb().update(customerVehicles).set({ archivedAt: new Date() }).where(and(live(customerId), eq(customerVehicles.id, id))).returning({ id: customerVehicles.id });
  if (!row) throw new AppError('NOT_FOUND', 'Véhicule introuvable.');
}
