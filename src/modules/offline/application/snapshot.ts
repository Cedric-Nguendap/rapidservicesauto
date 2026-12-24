import 'server-only';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { products, productVariants } from '@/modules/catalog/infra/schema';
import { customers } from '@/modules/customers/infra/schema';
import { listAppointments } from '@/modules/garage';
import { listInterventions } from '@/modules/interventions';
import { interventions, interventionTasks } from '@/modules/interventions/infra/schema';
import { variantOffers } from '@/modules/pricing/infra/schema';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { getVatRateBps } from '@/platform/settings';
import { can, type Actor } from '@/platform/rbac';
import type { OfflineSnapshot } from '../domain/operations';

const MAX_PRODUCTS = 20_000;
const MAX_CUSTOMERS = 5_000;

const seesProducts = (actor: Actor) => can(actor, 'orders.manage', 'stock.read', 'catalog.read');
const seesWorkshop = (actor: Actor) => can(actor, 'interventions.manage', 'interventions.assigned');

export const canWorkOffline = (actor: Actor) =>
  actor.isStaff && (seesProducts(actor) || seesWorkshop(actor) || can(actor, 'garage.read', 'customers.read'));

const productRows = () => getDb()
  .select({
    id: productVariants.id, name: products.name, label: productVariants.label, sku: productVariants.sku, barcode: productVariants.barcode,
    oem: sql<string>`coalesce((select string_agg(o.normalized, ' ') from product_oem_references o where o.product_id = "products"."id"), '')`,
    price: variantOffers.finalPrice, available: variantOffers.available, availability: productVariants.availability,
  })
  .from(productVariants)
  .innerJoin(products, eq(products.id, productVariants.productId))
  .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
  .where(and(isNull(productVariants.archivedAt), eq(products.status, 'published')))
  .orderBy(asc(products.name)).limit(MAX_PRODUCTS);

const customerRows = () => getDb()
  .select({
    id: customers.id, name: customers.name, companyName: customers.companyName, phone: customers.phone,
    plates: sql<string>`coalesce((select string_agg(v.registration_plate, ' ') from customer_vehicles v where v.customer_id = "customers"."id" and v.archived_at is null), '')`,
  })
  .from(customers).where(and(isNull(customers.archivedAt), isNull(customers.anonymizedAt)))
  .orderBy(desc(customers.updatedAt)).limit(MAX_CUSTOMERS);

/** Fiches ouvertes visibles par la personne : un mécanicien ne reçoit que les siennes. */
async function openSheets(actor: Actor): Promise<OfflineSnapshot['interventions']> {
  const [open, ready] = await Promise.all([
    listInterventions(actor, { view: 'en_cours', pageSize: 200 }),
    listInterventions(actor, { view: 'prets', pageSize: 100 }),
  ]);
  const ids = [...open.rows, ...ready.rows].map((i) => i.id);
  if (!ids.length) return [];
  const db = getDb();
  const [sheets, tasks] = await Promise.all([
    db.select().from(interventions).where(inArray(interventions.id, ids)).orderBy(asc(interventions.checkedInAt)),
    db.select().from(interventionTasks).where(inArray(interventionTasks.interventionId, ids)).orderBy(asc(interventionTasks.position)),
  ]);
  return sheets.map((i) => ({
    id: i.id, number: i.number, phase: i.phase, contactName: i.contactName, vehicleText: i.vehicleText,
    reportedProblem: i.reportedProblem, diagnosis: i.diagnosis, workToDo: i.workToDo,
    tasks: tasks.filter((t) => t.interventionId === i.id).map((t) => ({ id: t.id, description: t.description, status: t.status })),
  }));
}

/** Données copiées sur l'appareil : uniquement ce que la personne peut déjà voir dans le back-office. */
export async function getOfflineSnapshot(actor: Actor): Promise<OfflineSnapshot> {
  if (!canWorkOffline(actor) || !actor.userId) throw new AppError('FORBIDDEN', 'Votre rôle ne permet pas de travailler hors ligne.');
  const garage = can(actor, 'garage.read');
  const [productList, customerList, today, upcoming, sheets] = await Promise.all([
    seesProducts(actor) ? productRows() : [],
    can(actor, 'customers.read') ? customerRows() : [],
    garage ? listAppointments(actor, 'jour') : [],
    garage ? listAppointments(actor, 'a_venir') : [],
    seesWorkshop(actor) ? openSheets(actor) : [],
  ]);
  return {
    generatedAt: new Date().toISOString(),
    user: { id: actor.userId, name: actor.name },
    vatRateBps: await getVatRateBps(),
    allowed: { sale: can(actor, 'orders.manage') && can(actor, 'payments.collect'), stock: can(actor, 'stock.manage'), workshop: seesWorkshop(actor) },
    products: productList.map(({ availability, price, ...p }) => ({ ...p, price: price.toString(), inStock: availability === 'stock' })),
    customers: customerList.map(({ companyName, ...c }) => ({ ...c, name: companyName ?? c.name })),
    appointments: [...new Map([...today, ...upcoming].map((a) => [a.id, a])).values()].map((a) => ({
      id: a.id, number: a.number, startsAt: a.startsAt?.toISOString() ?? null, status: a.status, contactName: a.contactName, contactPhone: a.contactPhone,
      services: a.services, vehicle: a.vehicleText, resource: a.resource,
    })),
    interventions: sheets,
  };
}
