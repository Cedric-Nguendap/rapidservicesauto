import 'server-only';
import { and, asc, count, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { users } from '@/modules/identity/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor } from '@/platform/db/client';
import { contains } from '@/platform/db/helpers';
import { AppError } from '@/platform/errors';
import { can, requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { resolveCustomerName } from '../domain/identity';
import { consentRecords, customers } from '../infra/schema';
import { archiveAddress, listAddresses, saveAddress, type AddressInput } from './addresses';
import { archiveCustomerVehicle, listCustomerVehicles, saveCustomerVehicle, type CustomerVehicleInput } from './vehicles';

export const CUSTOMER_SOURCES = { web: 'Site', counter: 'Comptoir', phone: 'Téléphone', import: 'Import' } as const;
export const CONSENT_LABELS = { terms: 'Conditions de vente', privacy: 'Confidentialité', marketing_email: 'Offres par e-mail', marketing_sms: 'Offres par SMS', marketing_whatsapp: 'Offres par WhatsApp' } as const;

export interface CustomerInput {
  id: string | null; type: 'individual' | 'business'; name: string | null; companyName: string | null; taxId: string | null; tradeRegister: string | null;
  email: string | null; phone: string | null; internalNotes: string | null; source: keyof typeof CUSTOMER_SOURCES;
}

/** Le personnel du garage enregistre aussi des clients (comptoir, rendez-vous). */
const requireManager = (actor: Actor) => {
  if (!can(actor, 'garage.manage')) requirePermission(actor, 'customers.manage');
};

/** Reste à payer cumulé des factures du client (paiements réussis et avoirs déduits). Lu en SQL : la facturation dépend des clients, pas l'inverse. */
const debtSql = sql<string>`(select coalesce(sum(greatest(i.grand_total
    - (select coalesce(sum(c.amount), 0) from credit_notes c where c.invoice_id = i.id)
    - (select coalesce(sum(p.amount), 0) from payments p where p.invoice_id = i.id and p.status = 'completed'), 0)), 0)
  from invoices i where i.customer_id = "customers"."id")::text`;

export async function listCustomers(actor: Actor, { q, debtors = false, type, page = 1, pageSize = 30 }: {
  q?: string; debtors?: boolean; type?: 'individual' | 'business'; page?: number; pageSize?: number;
}) {
  requirePermission(actor, 'customers.read');
  const digits = q?.replace(/\D/g, '');
  const where = and(
    isNull(customers.archivedAt), isNull(customers.anonymizedAt),
    debtors ? sql`${debtSql}::bigint > 0` : undefined,
    type ? eq(customers.type, type) : undefined,
    q ? or(ilike(customers.name, contains(q)), ilike(customers.companyName, contains(q)), ilike(customers.email, contains(q)),
      digits && digits.length >= 4 ? ilike(customers.phone, contains(digits)) : undefined,
      sql`exists (select 1 from customer_vehicles v where v.customer_id = "customers"."id" and v.archived_at is null and v.registration_plate like ${contains(q.toUpperCase().replace(/[^A-Z0-9]/g, ''))})`) : undefined,
  );
  const db = getDb();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: customers.id, name: customers.name, companyName: customers.companyName, type: customers.type, phone: customers.phone, email: customers.email,
      source: customers.source, createdAt: customers.createdAt, creditAllowed: customers.creditAllowed, hasAccount: sql<boolean>`${customers.userId} is not null`,
      vehicles: sql<number>`(select count(*)::int from customer_vehicles v where v.customer_id = "customers"."id" and v.archived_at is null)`,
      debt: debtSql.mapWith((v) => BigInt(v ?? 0)),
    }).from(customers).where(where).orderBy(desc(customers.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ n: count() }).from(customers).where(where),
  ]);
  return { rows, total: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize) };
}

export async function getCustomer(actor: Actor, id: string) {
  requirePermission(actor, 'customers.read');
  const db = getDb();
  const [row] = await db.select({ customer: customers, accountEmail: users.email, lastLoginAt: users.lastLoginAt }).from(customers)
    .leftJoin(users, eq(users.id, customers.userId)).where(eq(customers.id, id));
  if (!row) return null;
  const [addressList, vehicles, consents] = await Promise.all([
    listAddresses(id),
    listCustomerVehicles(id),
    db.selectDistinctOn([consentRecords.purpose], { purpose: consentRecords.purpose, granted: consentRecords.granted, recordedAt: consentRecords.recordedAt, source: consentRecords.source })
      .from(consentRecords).where(eq(consentRecords.customerId, id)).orderBy(asc(consentRecords.purpose), desc(consentRecords.id)),
  ]);
  return { ...row.customer, account: row.customer.userId ? { email: row.accountEmail, lastLoginAt: row.lastLoginAt } : null, addresses: addressList, vehicles, consents };
}

export async function saveCustomer(actor: Actor, input: CustomerInput): Promise<string> {
  requireManager(actor);
  if (!input.phone && !input.email) {
    throw new AppError('VALIDATION_FAILED', 'Indiquez un téléphone ou un e-mail.', { fieldErrors: { phone: 'Téléphone ou e-mail obligatoire' } });
  }
  const named = resolveCustomerName(input);
  if ('error' in named) throw new AppError('VALIDATION_FAILED', named.error.message, { fieldErrors: { [named.error.field]: named.error.message } });
  const { id, ...values } = input;
  const pro = values.type === 'business';
  return getDb().transaction(async (tx) => {
    const [before] = id ? await tx.select().from(customers).where(eq(customers.id, id)).for('update') : [];
    if (id && !before) throw new AppError('NOT_FOUND', 'Client introuvable.');
    if (before?.anonymizedAt) throw new AppError('CONFLICT', 'Ce client a été anonymisé.');
    const data = {
      ...values, ...named, taxId: pro ? values.taxId : null, tradeRegister: pro ? values.tradeRegister : null, source: before?.source ?? values.source,
    };
    const [row] = id
      ? await tx.update(customers).set(data).where(eq(customers.id, id)).returning({ id: customers.id })
      : await tx.insert(customers).values(data).returning({ id: customers.id });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: id ? 'customer.updated' : 'customer.created', entityType: 'customer', entityId: row!.id,
      before: before ? { name: before.name, phone: before.phone, email: before.email } : undefined, after: { name: named.name, companyName: named.companyName, phone: input.phone, email: input.email },
    });
    return row!.id;
  });
}

const audited = async (actor: Actor, action: string, customerId: string, fn: () => Promise<unknown>) => {
  requireManager(actor);
  await fn();
  await recordAudit(getDb(), { actor: toAuditActor(actor), action, entityType: 'customer', entityId: customerId });
};

export const saveAddressForCustomer = (actor: Actor, customerId: string, id: string | null, input: AddressInput) =>
  audited(actor, id ? 'customer.address_updated' : 'customer.address_added', customerId, () => saveAddress(customerId, id, input));
export const archiveAddressForCustomer = (actor: Actor, customerId: string, id: string) =>
  audited(actor, 'customer.address_archived', customerId, () => archiveAddress(customerId, id));
export const saveVehicleForCustomer = (actor: Actor, customerId: string, id: string | null, input: CustomerVehicleInput) =>
  audited(actor, id ? 'customer.vehicle_updated' : 'customer.vehicle_added', customerId, () => saveCustomerVehicle(customerId, id, input));
export const archiveVehicleForCustomer = (actor: Actor, customerId: string, id: string) =>
  audited(actor, 'customer.vehicle_archived', customerId, () => archiveCustomerVehicle(customerId, id));

/** Identité de facturation d'un client (instantané copié sur la facture). */
export async function getBillingIdentity(executor: Executor, customerId: string) {
  const [row] = await executor
    .select({ name: customers.name, companyName: customers.companyName, taxId: customers.taxId, tradeRegister: customers.tradeRegister, email: customers.email, phone: customers.phone })
    .from(customers)
    .where(eq(customers.id, customerId));
  return row ?? null;
}
