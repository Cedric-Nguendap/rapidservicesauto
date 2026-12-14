import 'server-only';
import { and, asc, eq } from 'drizzle-orm';
import { mediaAssets } from '@/modules/media/infra/schema';
import { publicMediaUrl } from '@/modules/media';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { uniqueSlug } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { deleteOrDeactivate, removalMessage, type RemovalOutcome } from '@/platform/db/removal';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { checkService, type PricingType, type ResourceType } from '../domain/services';
import { garageServices } from '../infra/schema';

export interface ServiceInput {
  id: string | null;
  name: string;
  slug: string | null;
  shortDescription: string | null;
  description: string | null;
  pricingType: PricingType;
  price: bigint | null;
  durationMinutes: number | null;
  conditions: string | null;
  bookableOnline: boolean;
  requiredResourceType: ResourceType | null;
  isActive: boolean;
  position: number;
  /** `undefined` = image inchangée, `null` = retirer l'image. */
  imageMediaId?: string | null;
}

const withImage = () => getDb()
  .select({ service: garageServices, imageKey: mediaAssets.objectKey })
  .from(garageServices)
  .leftJoin(mediaAssets, eq(mediaAssets.id, garageServices.imageMediaId));

const present = (row: { service: typeof garageServices.$inferSelect; imageKey: string | null }) => ({ ...row.service, imageUrl: publicMediaUrl(row.imageKey) });
export type GarageService = ReturnType<typeof present>;

/** Toutes les prestations, actives ou non (back-office). */
export async function listServices(actor: Actor): Promise<GarageService[]> {
  requirePermission(actor, 'garage.read');
  return (await withImage().orderBy(asc(garageServices.position), asc(garageServices.name))).map(present);
}

export async function getService(actor: Actor, id: string): Promise<GarageService | null> {
  requirePermission(actor, 'garage.read');
  const [row] = await withImage().where(eq(garageServices.id, id));
  return row ? present(row) : null;
}

/** Prestations actives, dans l'ordre choisi par le garage (site public). */
export async function listPublicServices(): Promise<GarageService[]> {
  return (await withImage().where(eq(garageServices.isActive, true)).orderBy(asc(garageServices.position), asc(garageServices.name))).map(present);
}

export async function getPublicService(slug: string): Promise<GarageService | null> {
  const [row] = await withImage().where(and(eq(garageServices.slug, slug), eq(garageServices.isActive, true)));
  return row ? present(row) : null;
}

export async function saveService(actor: Actor, input: ServiceInput): Promise<string> {
  requirePermission(actor, 'garage.manage');
  const price = input.pricingType === 'on_quote' ? null : input.price;
  const errors = checkService({ ...input, price });
  if (Object.keys(errors).length) throw new AppError('VALIDATION_FAILED', 'Prestation incomplète.', { fieldErrors: errors });
  return getDb().transaction(async (tx) => {
    const [existing] = input.id ? await tx.select().from(garageServices).where(eq(garageServices.id, input.id)).for('update') : [];
    if (input.id && !existing) throw new AppError('NOT_FOUND', 'Prestation introuvable.');
    const values = {
      name: input.name,
      slug: await uniqueSlug(tx, garageServices, input.slug || input.name, input.id),
      shortDescription: input.shortDescription,
      description: input.description,
      pricingType: input.pricingType,
      price,
      durationMinutes: input.durationMinutes,
      conditions: input.conditions,
      bookableOnline: input.bookableOnline,
      requiredResourceType: input.requiredResourceType,
      isActive: input.isActive,
      position: input.position,
      ...(input.imageMediaId !== undefined ? { imageMediaId: input.imageMediaId } : {}),
    };
    const [row] = existing
      ? await tx.update(garageServices).set(values).where(eq(garageServices.id, existing.id)).returning({ id: garageServices.id })
      : await tx.insert(garageServices).values(values).returning({ id: garageServices.id });
    const snapshot = (s: { name: string; pricingType: string; price: bigint | null; isActive: boolean; bookableOnline: boolean }) =>
      ({ name: s.name, pricingType: s.pricingType, price: s.price?.toString() ?? null, isActive: s.isActive, bookableOnline: s.bookableOnline });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: existing ? 'garage_service.updated' : 'garage_service.created', entityType: 'garage_service', entityId: row!.id,
      before: existing ? snapshot(existing) : undefined, after: snapshot({ ...values, price }),
    });
    return row!.id;
  });
}

/** Supprime une prestation jamais réservée ; sinon la désactive (retirée du site et de la prise de rendez-vous). */
export async function deleteService(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'garage.manage');
  return getDb().transaction(async (tx) => {
    const [service] = await tx.select().from(garageServices).where(eq(garageServices.id, id)).for('update');
    if (!service) throw new AppError('NOT_FOUND', 'Prestation introuvable.');
    const outcome = await deleteOrDeactivate(tx, garageServices, id);
    await recordAudit(tx, { actor: toAuditActor(actor), action: outcome === 'deleted' ? 'garage.service_deleted' : 'garage.service_deactivated', entityType: 'garage_service', entityId: id, before: { name: service.name } });
    return { outcome, message: removalMessage(outcome, `Prestation « ${service.name} »`, 'elle figure dans des rendez-vous ; elle n’est plus proposée aux clients', true) };
  });
}
