import 'server-only';
import { and, asc, eq, sql } from 'drizzle-orm';
import { notify } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { logger } from '@/platform/logger';
import { format, money } from '@/platform/money';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { deriveToken } from '@/platform/security/derive';
import { getSetting } from '@/platform/settings';
import { checkDueDate, dayOf, isOverdue, MAX_PAYMENT_REMINDERS, nextReminderDay } from '../domain/debts';
import { invoiceFollowups, invoices } from '../infra/schema';

/*
 * Impayés des factures d'atelier : reste à payer calculé à la lecture (paiements réussis et avoirs), échéance
 * et motif gardés à côté de la facture (qui ne change jamais), relances automatiques et manuelles.
 */

const credited = sql`(select coalesce(sum(c.amount), 0) from credit_notes c where c.invoice_id = ${invoices.id})`;
const paid = sql`(select coalesce(sum(p.amount), 0) from payments p where p.invoice_id = ${invoices.id} and p.status = 'completed')`;
/** Reste à payer d'une facture, jamais négatif (même règle que `invoiceBalance`). */
export const invoiceDueSql = sql<string>`greatest(${invoices.grandTotal} - ${credited} - ${paid}, 0)::text`.mapWith((v) => BigInt(v ?? 0));
/** Facture avec un reste à payer. */
export const unpaidSql = sql`${invoices.grandTotal} - ${credited} - ${paid} > 0`;

export const today = () => dayOf(new Date());
const formatDay = (day: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/**
 * Lien de paiement du client : la page de suivi de l'intervention, ou celle de la commande pour une vente à crédit
 * (paiement Mobile Money ou au garage). Mêmes liens signés que les modules atelier et ventes.
 */
const payUrl = (invoice: { interventionId: string | null; orderId: string | null; reference: string | null }) => {
  const app = getEnv().APP_URL;
  if (!invoice.reference) return `${app}/compte`;
  if (invoice.interventionId) return `${app}/interventions/${invoice.reference}?t=${deriveToken('intervention', invoice.interventionId)}`;
  if (invoice.orderId) return `${app}/commande/${invoice.reference}?t=${deriveToken('order', invoice.orderId)}`;
  return `${app}/compte`;
};

export interface FollowupInput {
  dueDate: string | null;
  note: string | null;
}

/** Enregistre l'échéance et le motif dans la transaction appelante (création ou mise à jour). */
export async function saveFollowup(tx: Transaction, actor: Actor, invoiceId: string, input: FollowupInput): Promise<void> {
  const problem = checkDueDate(input.dueDate, today());
  if (problem) throw new AppError('VALIDATION_FAILED', problem, { fieldErrors: { dueDate: problem } });
  const note = input.note?.trim() || null;
  const by = actor.type === 'user' ? actor.userId : null;
  await tx.insert(invoiceFollowups).values({ invoiceId, dueDate: input.dueDate, note, updatedBy: by })
    .onConflictDoUpdate({ target: invoiceFollowups.invoiceId, set: { dueDate: input.dueDate, note, updatedBy: by } });
  await recordAudit(tx, {
    actor: toAuditActor(actor), action: 'invoice.followup', entityType: 'invoice', entityId: invoiceId,
    after: { dueDate: input.dueDate, note }, reason: note ?? undefined,
  });
}

/** Échéance et motif d'une facture d'atelier encore due (fiche de l'intervention). */
export async function updateInvoiceFollowup(actor: Actor, invoiceId: string, input: FollowupInput): Promise<void> {
  requirePermission(actor, 'payments.collect');
  await getDb().transaction(async (tx) => {
    const [row] = await tx.select({ id: invoices.id, due: invoiceDueSql }).from(invoices).where(eq(invoices.id, invoiceId));
    if (!row) throw new AppError('NOT_FOUND', 'Facture introuvable.');
    if (row.due <= 0n) throw new AppError('CONFLICT', 'Cette facture est réglée : aucune échéance à suivre.');
    await saveFollowup(tx, actor, invoiceId, input);
  });
}

export async function invoiceFollowup(executor: Executor, invoiceId: string) {
  const [row] = await executor.select().from(invoiceFollowups).where(eq(invoiceFollowups.invoiceId, invoiceId));
  return row ?? null;
}

/* ---------- Dettes d'un client, synthèse ---------- */

export interface CustomerDebt {
  total: bigint;
  overdue: bigint;
  invoices: { id: string; number: string; reference: string | null; interventionId: string | null; orderId: string | null; issuedAt: Date; grandTotal: bigint; due: bigint; dueDate: string | null; note: string | null; overdue: boolean; payUrl: string }[];
}

/** Factures non réglées d'un client, les plus anciennes d'abord. */
export async function customerDebts(customerId: string, executor: Executor = getDb()): Promise<CustomerDebt> {
  const rows = await executor.select({
    id: invoices.id, number: invoices.number, reference: invoices.reference, interventionId: invoices.interventionId, orderId: invoices.orderId, issuedAt: invoices.issuedAt,
    grandTotal: invoices.grandTotal, due: invoiceDueSql, dueDate: invoiceFollowups.dueDate, note: invoiceFollowups.note,
  }).from(invoices).leftJoin(invoiceFollowups, eq(invoiceFollowups.invoiceId, invoices.id))
    .where(and(eq(invoices.customerId, customerId), unpaidSql)).orderBy(asc(invoices.issuedAt));
  const day = today();
  const list = rows.map((r) => ({ ...r, overdue: isOverdue(r.due, r.dueDate, day), payUrl: payUrl(r) }));
  return {
    total: list.reduce((s, r) => s + r.due, 0n),
    overdue: list.filter((r) => r.overdue).reduce((s, r) => s + r.due, 0n),
    invoices: list,
  };
}

/** Montant dû par un client (alerte à l'ouverture d'une intervention ou d'une vente). */
export async function customerDebtTotal(customerId: string, executor: Executor = getDb()): Promise<bigint> {
  const [row] = await executor.select({ total: sql<string>`coalesce(sum(greatest(${invoices.grandTotal} - ${credited} - ${paid}, 0)), 0)::text` })
    .from(invoices).where(eq(invoices.customerId, customerId));
  return BigInt(row?.total ?? '0');
}

/** Tableau de bord : total des restes à payer et part en retard. */
export async function debtSummary(actor: Actor) {
  requirePermission(actor, 'invoices.read');
  const day = today();
  const [row] = await getDb().select({
    count: sql<number>`count(*)::int`,
    total: sql<string>`coalesce(sum(d.due), 0)::text`,
    overdueCount: sql<number>`count(*) filter (where d.due_date < ${day})::int`,
    overdueTotal: sql<string>`coalesce(sum(d.due) filter (where d.due_date < ${day}), 0)::text`,
  }).from(sql`(select greatest(${invoices.grandTotal} - ${credited} - ${paid}, 0) as due, ${invoiceFollowups.dueDate} as due_date
      from ${invoices} left join ${invoiceFollowups} on ${invoiceFollowups.invoiceId} = ${invoices.id} where ${unpaidSql}) d`);
  return { count: row?.count ?? 0, total: BigInt(row?.total ?? '0'), overdueCount: row?.overdueCount ?? 0, overdueTotal: BigInt(row?.overdueTotal ?? '0') };
}

/* ---------- Relances ---------- */

type DueInvoice = {
  id: string; number: string; reference: string | null; interventionId: string | null; orderId: string | null; customerId: string; billTo: typeof invoices.$inferSelect['billTo'];
  due: bigint; dueDate: string | null;
};

async function remind(tx: Transaction, invoice: DueInvoice, sent: number): Promise<void> {
  const name = invoice.billTo.companyName ?? invoice.billTo.name;
  await notify(tx, {
    event: 'invoice.payment_reminder', to: { email: invoice.billTo.email, phone: invoice.billTo.phone, customerId: invoice.customerId },
    dedupeKey: `invoice:${invoice.id}:reminder:${sent + 1}`,
    data: { name, number: invoice.number, due: format(money(invoice.due)), dueDate: invoice.dueDate ? formatDay(invoice.dueDate) : 'dès que possible', url: payUrl(invoice) },
  });
  await tx.insert(invoiceFollowups).values({ invoiceId: invoice.id, remindersSent: 1, lastReminderAt: new Date() })
    .onConflictDoUpdate({ target: invoiceFollowups.invoiceId, set: { remindersSent: sql`${invoiceFollowups.remindersSent} + 1`, lastReminderAt: new Date() } });
}

const dueSelection = {
  id: invoices.id, number: invoices.number, reference: invoices.reference, interventionId: invoices.interventionId, orderId: invoices.orderId, customerId: invoices.customerId,
  billTo: invoices.billTo, issuedAt: invoices.issuedAt, due: invoiceDueSql, dueDate: invoiceFollowups.dueDate,
  remindersSent: sql<number>`coalesce(${invoiceFollowups.remindersSent}, 0)`.mapWith(Number), lastReminderAt: invoiceFollowups.lastReminderAt,
};

/**
 * Relances automatiques (tâche quotidienne) : à l'échéance, sinon N jours après la facture, puis tous les N jours,
 * 3 fois au plus. N : Paramètres › Facturation (vide = aucune relance). Idempotent : clé de déduplication par relance.
 */
export async function sendPaymentReminders(now = new Date()): Promise<number> {
  const every = await getSetting('billing.payment_reminder_days');
  if (!every) return 0;
  const day = dayOf(now);
  const rows = await getDb().select(dueSelection).from(invoices).leftJoin(invoiceFollowups, eq(invoiceFollowups.invoiceId, invoices.id))
    // Factures d'atelier et ventes à crédit : une commande ordinaire est réglée avant d'être facturée.
    .where(and(unpaidSql, sql`coalesce(${invoiceFollowups.remindersSent}, 0) < ${MAX_PAYMENT_REMINDERS}`))
    .orderBy(asc(invoices.issuedAt)).limit(500);
  let sent = 0;
  for (const r of rows) {
    const next = nextReminderDay({
      due: r.due, issuedDay: dayOf(r.issuedAt), dueDate: r.dueDate, remindersSent: r.remindersSent, lastReminderDay: r.lastReminderAt ? dayOf(r.lastReminderAt) : null,
    }, every);
    if (!next || next > day) continue;
    try {
      await getDb().transaction((tx) => remind(tx, r, r.remindersSent));
      sent += 1;
    } catch (error) {
      logger.error('Relance de facture impossible', { invoiceId: r.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return sent;
}

/** Relance immédiate demandée par le personnel (en plus des relances automatiques). */
export async function remindInvoiceNow(actor: Actor, invoiceId: string): Promise<void> {
  requirePermission(actor, 'payments.collect');
  await getDb().transaction(async (tx) => {
    const [r] = await tx.select(dueSelection).from(invoices).leftJoin(invoiceFollowups, eq(invoiceFollowups.invoiceId, invoices.id)).where(eq(invoices.id, invoiceId));
    if (!r) throw new AppError('NOT_FOUND', 'Facture introuvable.');
    if (r.due <= 0n) throw new AppError('CONFLICT', 'Cette facture est déjà réglée.');
    if (!r.billTo.email && !r.billTo.phone) throw new AppError('PRECONDITION_FAILED', 'Aucun e-mail ni téléphone pour prévenir ce client.');
    if (r.lastReminderAt && Date.now() - r.lastReminderAt.getTime() < 3_600_000) {
      throw new AppError('CONFLICT', 'Une relance vient d’être envoyée : attendez au moins une heure.');
    }
    await remind(tx, r, r.remindersSent);
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'invoice.reminded', entityType: 'invoice', entityId: invoiceId, after: { due: r.due.toString() } });
  });
}

/* ---------- Liste du back-office ---------- */

export type InvoiceStatusFilter = 'unpaid' | 'overdue';

/** Condition SQL des filtres « Impayées » et « En retard » de la liste des factures. */
export function invoiceStatusWhere(status: InvoiceStatusFilter | undefined) {
  if (status === 'unpaid') return unpaidSql;
  if (status === 'overdue') return and(unpaidSql, sql`${invoices.id} in (select f.invoice_id from invoice_followups f where f.due_date < ${today()})`);
  return undefined;
}
