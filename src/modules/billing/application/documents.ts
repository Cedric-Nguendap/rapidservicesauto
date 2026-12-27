import 'server-only';
import { and, asc, count, desc, eq, gte, ilike, lt, or, sql, sum } from 'drizzle-orm';
import { notify } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { format, money } from '@/platform/money';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { nextNumber } from '@/platform/sequences';
import { getSetting } from '@/platform/settings';
import {
  checkInvoiceTotals, creditableAmount, invoiceTax, receiptBalance, taxFromInclusive, type BillToSnapshot, type DocumentTax, type InvoiceLineInput, type SellerSnapshot,
} from '../domain/documents';
import { payments } from '@/modules/payments/infra/schema';
import { isOverdue } from '../domain/debts';
import { creditNotes, invoiceFollowups, invoiceLines, invoices, receipts } from '../infra/schema';
import { invoiceDueSql, invoiceStatusWhere, today, type InvoiceStatusFilter } from './debts';

/** Coordonnées du vendeur au moment de l'émission. La raison sociale est obligatoire sur tout document. */
export async function sellerSnapshot(executor: Executor = getDb()): Promise<SellerSnapshot> {
  // Requêtes successives : l'exécuteur peut être une transaction (une seule connexion).
  const legalName = await getSetting('company.legal_name', executor);
  const address = await getSetting('contact.address', executor);
  const phone = await getSetting('contact.phone', executor);
  const email = await getSetting('contact.email', executor);
  const taxId = await getSetting('company.tax_id', executor);
  const tradeRegister = await getSetting('company.trade_register', executor);
  return { legalName: legalName ?? 'Rapide Services Auto', address: address ?? null, phone: phone ?? null, email: email ?? null, taxId: taxId ?? null, tradeRegister: tradeRegister ?? null };
}

/* ---------- Reçus ---------- */

export interface ReceiptInput {
  paymentId: string;
  paymentReference: string;
  orderId: string | null;
  orderNumber: string | null;
  invoiceNumber?: string | null;
  customerId: string | null;
  payerName: string;
  amount: bigint;
  methodLabel: string;
  providerReference: string | null;
  /** Situation avant ce paiement : total dû et déjà réglé (reçu d'acompte s'il reste à payer). */
  balance?: { total: bigint; paidBefore: bigint } | null;
}

/** Émet le reçu d'un paiement réussi, dans la transaction du paiement. Idempotent : un seul reçu par paiement. */
export async function issueReceipt(tx: Transaction, input: ReceiptInput): Promise<string> {
  const [existing] = await tx.select({ id: receipts.id }).from(receipts).where(eq(receipts.paymentId, input.paymentId));
  if (existing) return existing.id;
  const [row] = await tx.insert(receipts).values({
    number: await nextNumber(tx, 'REC'),
    paymentId: input.paymentId,
    orderId: input.orderId,
    customerId: input.customerId,
    amount: input.amount,
    snapshot: {
      seller: await sellerSnapshot(tx), payerName: input.payerName, orderNumber: input.orderNumber, invoiceNumber: input.invoiceNumber ?? null, methodLabel: input.methodLabel,
      providerReference: input.providerReference, paymentReference: input.paymentReference,
      balance: input.balance ? receiptBalance(input.balance.total, input.balance.paidBefore, input.amount) : null,
    },
  }).returning({ id: receipts.id });
  return row!.id;
}

/* ---------- Factures ---------- */

export interface InvoiceInput {
  type: 'parts_sale' | 'service';
  customerId: string;
  orderId?: string | null;
  interventionId?: string | null;
  reference: string | null;
  /** Numéro du bon de commande du client (professionnels). */
  purchaseOrderNumber?: string | null;
  billTo: BillToSnapshot;
  lines: InvoiceLineInput[];
  subtotal: bigint;
  discountTotal: bigint;
  shippingTotal: bigint;
  /** Total dû, TVA comprise : doit égaler lignes + TVA. */
  grandTotal: bigint;
  /** TVA figée par le document d'origine (commande, devis accepté) ou taux du moment. */
  tax: DocumentTax;
  notifyTo?: { email: string | null; phone: string | null; url: string };
}

/** Les factures restent désactivées tant que la numérotation, les mentions et les taxes ne sont pas validées (A5/B5). */
export async function invoicesEnabled(executor: Executor = getDb()): Promise<boolean> {
  return (await getSetting('billing.invoices_enabled', executor)) === true;
}

/**
 * Émet une facture dans la transaction appelante : numéro continu, coordonnées, taux et mentions figés.
 * Refuse si la facturation est désactivée, si le document existe déjà ou si les montants sont incohérents.
 */
export async function issueInvoice(tx: Transaction, actor: Actor, input: InvoiceInput): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'invoices.manage');
  if (!(await invoicesEnabled(tx))) throw new AppError('CONFLICT', 'La facturation n’est pas activée. Activez-la dans Paramètres › Facturation après validation comptable.');
  const legalName = await getSetting('company.legal_name', tx);
  const mentions = await getSetting('billing.legal_mentions', tx);
  if (!legalName || !mentions) throw new AppError('CONFLICT', 'Renseignez la raison sociale et les mentions légales des factures avant d’émettre une facture.');
  const problem = checkInvoiceTotals(input.lines, input.grandTotal, input.tax);
  if (problem) throw new AppError('VALIDATION_FAILED', problem);
  if (input.orderId) {
    const [existing] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.orderId, input.orderId));
    if (existing) throw new AppError('CONFLICT', `Cette commande a déjà la facture ${existing.number}.`);
  }

  const { tax } = invoiceTax(input.lines, input.tax);
  const number = await nextNumber(tx, 'FAC');
  const [invoice] = await tx.insert(invoices).values({
    number, type: input.type, customerId: input.customerId, orderId: input.orderId ?? null, interventionId: input.interventionId ?? null,
    seller: await sellerSnapshot(tx), billTo: input.billTo, reference: input.reference, purchaseOrderNumber: input.purchaseOrderNumber ?? null,
    subtotal: input.subtotal, discountTotal: input.discountTotal, shippingTotal: input.shippingTotal, grandTotal: input.grandTotal,
    taxRateBps: input.tax.rateBps, taxTotal: tax, pricesIncludeTax: input.tax.pricesIncludeTax, legalMentions: mentions, issuedBy: actor.type === 'user' ? actor.userId : null,
  }).returning({ id: invoices.id });
  await tx.insert(invoiceLines).values(input.lines.map((line, position) => ({ ...line, invoiceId: invoice!.id, position })));
  await recordAudit(tx, { actor: toAuditActor(actor), action: 'invoice.issued', entityType: 'invoice', entityId: invoice!.id, after: { number, grandTotal: input.grandTotal.toString(), reference: input.reference } });
  if (input.notifyTo) {
    await notify(tx, {
      event: 'invoice.issued', to: { email: input.notifyTo.email, phone: input.notifyTo.phone, customerId: input.customerId }, dedupeKey: `invoice:${invoice!.id}`,
      attachment: { kind: 'invoice', id: invoice!.id },
      data: { name: input.billTo.companyName ?? input.billTo.name, number, total: format(money(input.grandTotal)), url: input.notifyTo.url },
    });
  }
  return { id: invoice!.id, number };
}

export const creditedFor = (executor: Executor, invoiceId: string) =>
  executor.select({ total: sum(creditNotes.amount).mapWith((v) => BigInt(v ?? 0)) }).from(creditNotes).where(eq(creditNotes.invoiceId, invoiceId)).then((r) => r[0]?.total ?? 0n);

/** Avoir sur une facture émise : partiel ou total, jamais au-delà du montant facturé. */
export async function issueCreditNote(actor: Actor, invoiceId: string, input: { amount: bigint; reason: string }): Promise<string> {
  requirePermission(actor, 'invoices.manage');
  return getDb().transaction(async (tx) => {
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
    if (!invoice) throw new AppError('NOT_FOUND', 'Facture introuvable.');
    const remaining = creditableAmount(invoice.grandTotal, await creditedFor(tx, invoice.id));
    if (input.amount <= 0n || input.amount > remaining) throw new AppError('VALIDATION_FAILED', `Montant de l’avoir : entre 1 et ${format(money(remaining))}.`);
    const number = await nextNumber(tx, 'AV');
    const [note] = await tx.insert(creditNotes).values({
      number, invoiceId, reason: input.reason, amount: input.amount, taxTotal: taxFromInclusive(input.amount, invoice.taxRateBps), issuedBy: actor.type === 'user' ? actor.userId : null,
    }).returning({ id: creditNotes.id });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'credit_note.issued', entityType: 'invoice', entityId: invoice.id, after: { number, amount: input.amount.toString() }, reason: input.reason });
    return note!.id;
  });
}

/* ---------- Consultation ---------- */

export interface OrderDocuments {
  receipts: { id: string; number: string; amount: bigint; issuedAt: Date; paymentId: string }[];
  invoice: { id: string; number: string; grandTotal: bigint; issuedAt: Date; credited: bigint } | null;
  creditNotes: { id: string; number: string; amount: bigint; reason: string; issuedAt: Date }[];
}

export async function listOrderDocuments(orderId: string): Promise<OrderDocuments> {
  const db = getDb();
  const [receiptRows, [invoice]] = await Promise.all([
    db.select({ id: receipts.id, number: receipts.number, amount: receipts.amount, issuedAt: receipts.issuedAt, paymentId: receipts.paymentId }).from(receipts).where(eq(receipts.orderId, orderId)).orderBy(asc(receipts.issuedAt)),
    db.select({ id: invoices.id, number: invoices.number, grandTotal: invoices.grandTotal, issuedAt: invoices.issuedAt }).from(invoices).where(eq(invoices.orderId, orderId)),
  ]);
  const notes = invoice
    ? await db.select({ id: creditNotes.id, number: creditNotes.number, amount: creditNotes.amount, reason: creditNotes.reason, issuedAt: creditNotes.issuedAt }).from(creditNotes).where(eq(creditNotes.invoiceId, invoice.id)).orderBy(asc(creditNotes.issuedAt))
    : [];
  return {
    receipts: receiptRows,
    invoice: invoice ? { ...invoice, credited: notes.reduce((s, n) => s + n.amount, 0n) } : null,
    creditNotes: notes,
  };
}

export type DocumentKind = 'receipt' | 'invoice' | 'credit_note';

/** Rattachement d'un document, pour vérifier qui peut le télécharger. */
export async function documentOwner(kind: DocumentKind, id: string): Promise<{ orderId: string | null; interventionId: string | null; customerId: string | null } | null> {
  const db = getDb();
  if (kind === 'receipt') {
    const [r] = await db.select({ orderId: receipts.orderId, interventionId: invoices.interventionId, customerId: receipts.customerId }).from(receipts)
      .innerJoin(payments, eq(payments.id, receipts.paymentId)).leftJoin(invoices, eq(invoices.id, payments.invoiceId)).where(eq(receipts.id, id));
    return r ?? null;
  }
  if (kind === 'invoice') {
    const [r] = await db.select({ orderId: invoices.orderId, interventionId: invoices.interventionId, customerId: invoices.customerId }).from(invoices).where(eq(invoices.id, id));
    return r ?? null;
  }
  const [r] = await db.select({ orderId: invoices.orderId, interventionId: invoices.interventionId, customerId: invoices.customerId }).from(creditNotes)
    .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId)).where(eq(creditNotes.id, id));
  return r ?? null;
}

export async function loadReceipt(id: string) {
  const [row] = await getDb().select().from(receipts).where(eq(receipts.id, id));
  return row ?? null;
}

export async function loadInvoice(id: string) {
  const [invoice] = await getDb().select().from(invoices).where(eq(invoices.id, id));
  if (!invoice) return null;
  const lines = await getDb().select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.position));
  // Déjà réglé : paiements de la facture, ou de sa commande (vente payée avant la facture).
  const [{ paid } = { paid: 0n }] = await getDb().select({ paid: sql<string>`coalesce(sum(${payments.amount}), 0)::text`.mapWith((v) => BigInt(v ?? 0)) }).from(payments)
    .where(and(eq(payments.status, 'completed'), invoice.orderId ? or(eq(payments.invoiceId, id), eq(payments.orderId, invoice.orderId)) : eq(payments.invoiceId, id)));
  return { ...invoice, lines, credited: await creditedFor(getDb(), id), paid };
}

export async function loadCreditNote(id: string) {
  const [note] = await getDb().select().from(creditNotes).where(eq(creditNotes.id, id));
  if (!note) return null;
  const [invoice] = await getDb().select().from(invoices).where(eq(invoices.id, note.invoiceId));
  return { ...note, invoice: invoice! };
}

/** Liste du back-office : factures émises, avoirs imputés, reste à payer et échéance ; filtres « impayées » et « en retard ». */
export async function listInvoices(actor: Actor, { q, from, to, status, page = 1, pageSize = 30 }: {
  q?: string; from?: Date; to?: Date; status?: InvoiceStatusFilter; page?: number; pageSize?: number;
}) {
  requirePermission(actor, 'invoices.read');
  const term = q?.trim();
  const where = and(
    term ? or(
      ilike(invoices.number, `%${term}%`), ilike(invoices.reference, `%${term}%`), ilike(invoices.purchaseOrderNumber, `%${term}%`),
      sql`${invoices.billTo}->>'name' ilike ${`%${term}%`}`, sql`${invoices.billTo}->>'companyName' ilike ${`%${term}%`}`,
    ) : undefined,
    from ? gte(invoices.issuedAt, from) : undefined,
    to ? lt(invoices.issuedAt, to) : undefined,
    invoiceStatusWhere(status),
  );
  const db = getDb();
  const day = today();
  const [rows, [total]] = await Promise.all([
    db.select({
      id: invoices.id, number: invoices.number, type: invoices.type, reference: invoices.reference, orderId: invoices.orderId,
      purchaseOrderNumber: invoices.purchaseOrderNumber,
      customerName: sql<string>`coalesce(${invoices.billTo}->>'companyName', ${invoices.billTo}->>'name')`, grandTotal: invoices.grandTotal, taxTotal: invoices.taxTotal, issuedAt: invoices.issuedAt,
      credited: sql<string>`(select coalesce(sum(c.amount), 0) from credit_notes c where c.invoice_id = "invoices"."id")`.mapWith((v) => BigInt(v)),
      interventionId: invoices.interventionId, due: invoiceDueSql, dueDate: invoiceFollowups.dueDate,
    }).from(invoices).leftJoin(invoiceFollowups, eq(invoiceFollowups.invoiceId, invoices.id))
      .where(where).orderBy(desc(invoices.issuedAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({
      n: count(), amount: sum(invoices.grandTotal).mapWith((v) => BigInt(v ?? 0)),
      due: sql<string>`coalesce(sum(${invoiceDueSql}::bigint), 0)::text`.mapWith((v) => BigInt(v ?? 0)),
    }).from(invoices).where(where),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, overdue: isOverdue(r.due, r.dueDate, day) })),
    total: total?.amount ?? 0n, due: total?.due ?? 0n, count: total?.n ?? 0, pageCount: Math.ceil((total?.n ?? 0) / pageSize),
  };
}

/** Facture d'une intervention, s'il y en a une (la restitution du véhicule en dépend). */
export async function interventionInvoice(executor: Executor, interventionId: string): Promise<{ id: string; number: string } | null> {
  const [row] = await executor.select({ id: invoices.id, number: invoices.number }).from(invoices).where(eq(invoices.interventionId, interventionId));
  return row ?? null;
}
