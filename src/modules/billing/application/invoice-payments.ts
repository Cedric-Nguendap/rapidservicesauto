import 'server-only';
import { and, asc, eq, sum } from 'drizzle-orm';
import { notify } from '@/modules/notifications';
import { COUNTER_METHOD_LABELS, failureLabel, recordManualPayment, type CounterMethod } from '@/modules/payments';
import { payments } from '@/modules/payments/infra/schema';
import { recordAudit } from '@/platform/audit';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { format, money } from '@/platform/money';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { checkCollectAmount } from '../domain/debts';
import { creditableAmount } from '../domain/documents';
import { invoices, receipts } from '../infra/schema';
import { creditedFor, issueReceipt } from './documents';

/*
 * Règlement des factures d'atelier : au comptoir (saisi par le personnel) ou par Mobile Money.
 * Le solde se calcule toujours à partir des paiements réussis et des avoirs : rien n'est recopié.
 */

type Payment = typeof payments.$inferSelect;
type Invoice = typeof invoices.$inferSelect;

export interface InvoiceBalance {
  grandTotal: bigint;
  credited: bigint;
  paid: bigint;
  /** Reste à payer, jamais négatif. */
  due: bigint;
}

const paidFor = (executor: Executor, invoiceId: string) =>
  executor.select({ total: sum(payments.amount).mapWith((v) => BigInt(v ?? 0)) }).from(payments)
    .where(and(eq(payments.invoiceId, invoiceId), eq(payments.status, 'completed'))).then((r) => r[0]?.total ?? 0n);

export async function invoiceBalance(executor: Executor, invoiceId: string): Promise<InvoiceBalance | null> {
  const [invoice] = await executor.select({ grandTotal: invoices.grandTotal }).from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice) return null;
  const credited = await creditedFor(executor, invoiceId);
  const paid = await paidFor(executor, invoiceId);
  const remaining = creditableAmount(invoice.grandTotal, credited);
  return { grandTotal: invoice.grandTotal, credited, paid, due: remaining > paid ? remaining - paid : 0n };
}

/** Verrou de la facture (les documents ne sont jamais modifiés : le verrou sérialise seulement les encaissements). */
export async function lockInvoice(tx: Transaction, invoiceId: string): Promise<Invoice> {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
  if (!invoice) throw new AppError('NOT_FOUND', 'Facture introuvable.');
  return invoice;
}

export interface CollectResult {
  receiptId: string;
  /** Montant encaissé. */
  amount: bigint;
  /** Reste à payer après l'encaissement. */
  due: bigint;
}

/**
 * Encaissement au comptoir d'une facture d'atelier dans la transaction appelante : tout le solde par défaut,
 * ou un acompte (paiement partiel). Paiement réussi et reçu sont créés ensemble.
 */
export async function collectInvoicePaymentIn(
  tx: Transaction, actor: Actor, invoiceId: string, method: CounterMethod, amount?: bigint | null, options: { orderInvoice?: boolean } = {},
): Promise<CollectResult> {
  requirePermission(actor, 'payments.collect');
  if (!(method in COUNTER_METHOD_LABELS)) throw new AppError('VALIDATION_FAILED', 'Moyen de paiement inconnu.');
  const invoice = await lockInvoice(tx, invoiceId);
  // Une facture de commande s'encaisse depuis la commande (vente à crédit), qui met aussi à jour son statut de paiement.
  if (!invoice.interventionId && !(options.orderInvoice && invoice.orderId)) throw new AppError('PRECONDITION_FAILED', 'Une facture de commande s’encaisse depuis la commande.');
  const { due, paid } = (await invoiceBalance(tx, invoice.id))!;
  const collected = amount ?? due;
  const problem = checkCollectAmount(collected, due);
  if (problem) throw new AppError(due <= 0n ? 'CONFLICT' : 'VALIDATION_FAILED', problem, { fieldErrors: { amount: problem } });
  const payment = await recordManualPayment(tx, { invoiceId: invoice.id, customerId: invoice.customerId, amount: collected, method, collectedBy: actor.userId });
  const receiptId = await issueReceipt(tx, {
    paymentId: payment.id, paymentReference: payment.reference, orderId: null, orderNumber: null, invoiceNumber: invoice.number,
    customerId: invoice.customerId, payerName: invoice.billTo.companyName ?? invoice.billTo.name, amount: collected, methodLabel: COUNTER_METHOD_LABELS[method], providerReference: null,
    balance: { total: due + paid, paidBefore: paid },
  });
  await recordAudit(tx, {
    actor: toAuditActor(actor), action: 'invoice.payment_collected', entityType: 'invoice', entityId: invoice.id,
    after: { amount: collected.toString(), method, reference: payment.reference, remaining: (due - collected).toString() },
  });
  return { receiptId, amount: collected, due: due - collected };
}

/** Encaissement au comptoir (solde ou acompte) d'une facture d'atelier. */
export async function collectInvoicePayment(actor: Actor, invoiceId: string, method: CounterMethod, amount?: bigint | null): Promise<CollectResult> {
  return getDb().transaction((tx) => collectInvoicePaymentIn(tx, actor, invoiceId, method, amount));
}

const urlOf = (payment: Payment) => (typeof payment.metadata?.url === 'string' ? payment.metadata.url : '');

/** Paiement Mobile Money d'une facture confirmé par le prestataire : reçu et message au client. Appelé dans la transaction du paiement. */
export async function applyInvoicePayment(tx: Transaction, payment: Payment): Promise<void> {
  if (!payment.invoiceId) return;
  const invoice = await lockInvoice(tx, payment.invoiceId);
  const payer = invoice.billTo.companyName ?? invoice.billTo.name;
  // Le paiement est déjà « réussi » ici : il figure dans le solde relu.
  const { due, paid } = (await invoiceBalance(tx, invoice.id))!;
  const receiptId = await issueReceipt(tx, {
    paymentId: payment.id, paymentReference: payment.reference, orderId: null, orderNumber: null, invoiceNumber: invoice.number, customerId: invoice.customerId,
    payerName: payer, amount: payment.amount, methodLabel: `Mobile Money${payment.providerChannel ? ` (${payment.providerChannel})` : ''}`, providerReference: payment.providerTransactionId,
    balance: { total: due + paid, paidBefore: paid - payment.amount },
  });
  await recordAudit(tx, {
    actor: { type: 'webhook', source: 'pawapay' }, action: 'invoice.payment_received', entityType: 'invoice', entityId: invoice.id,
    after: { amount: payment.amount.toString(), reference: payment.reference },
  });
  await notify(tx, {
    event: 'payment.succeeded', to: { email: invoice.billTo.email, phone: invoice.billTo.phone, customerId: invoice.customerId }, dedupeKey: `payment:${payment.id}:succeeded`,
    attachment: { kind: 'receipt', id: receiptId },
    data: { name: payer, number: invoice.number, amount: format(money(payment.amount)), url: urlOf(payment) },
  });
}

/** Paiement Mobile Money d'une facture échoué : le client peut relancer depuis son lien de suivi. */
export async function notifyInvoicePaymentFailed(tx: Transaction, payment: Payment, failureCode: string): Promise<void> {
  if (!payment.invoiceId) return;
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, payment.invoiceId));
  if (!invoice) return;
  await notify(tx, {
    event: 'payment.failed', to: { email: invoice.billTo.email, phone: invoice.billTo.phone, customerId: invoice.customerId }, dedupeKey: `payment:${payment.id}:failed`,
    data: { name: invoice.billTo.companyName ?? invoice.billTo.name, number: invoice.number, reason: failureLabel(failureCode), url: urlOf(payment) },
  });
}

/** Reçus émis pour les paiements d'une facture. */
export const invoiceReceipts = (invoiceId: string, executor: Executor = getDb()) =>
  executor.select({ id: receipts.id, number: receipts.number, amount: receipts.amount, issuedAt: receipts.issuedAt }).from(receipts)
    .innerJoin(payments, eq(payments.id, receipts.paymentId)).where(eq(payments.invoiceId, invoiceId)).orderBy(asc(receipts.issuedAt));
