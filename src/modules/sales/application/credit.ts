import 'server-only';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { customerDebtTotal, dayOf, invoiceBalance, invoiceFollowup, invoicesEnabled, isOverdue, saveFollowup } from '@/modules/billing';
import { invoices } from '@/modules/billing/infra/schema';
import { customerCredit } from '@/modules/customers';
import { getDb, type Executor, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { format, money } from '@/platform/money';
import { systemActor, type Actor } from '@/platform/rbac';
import { creditRefusal, paymentTerms, type CreditTerms } from '../domain/credit';
import { orders } from '../infra/schema';
import { issueOrderInvoice, type InvoicedOrder } from './invoicing';

/*
 * Vente à crédit : un client autorisé emporte sa commande et paie plus tard.
 * La commande (moyen « on_account ») n'expire pas et se remet sans encaissement ; à la remise, la facture est émise
 * avec une échéance. Elle suit ensuite le circuit des impayés (acomptes, Mobile Money, relances, dettes).
 */

/** Commandes à crédit pas encore facturées (ni remises ni annulées) : elles comptent dans l'encours. */
async function openCreditOrders(executor: Executor, customerId: string): Promise<bigint> {
  const [row] = await executor.select({ total: sql<string>`coalesce(sum(${orders.grandTotal} - ${orders.amountPaid}), 0)::text` }).from(orders).where(and(
    eq(orders.customerId, customerId), eq(orders.paymentMethod, 'on_account'), notInArray(orders.status, ['completed', 'cancelled']), inArray(orders.paymentStatus, ['unpaid', 'pending']),
  ));
  return BigInt(row?.total ?? '0');
}

/** Encours d'un client : factures non réglées + commandes à crédit en cours. */
export async function creditExposure(executor: Executor, customerId: string): Promise<bigint> {
  const [debt, open] = await Promise.all([customerDebtTotal(customerId, executor), openCreditOrders(executor, customerId)]);
  return debt + open;
}

/** Conditions et encours, pour l'écran de commande et la fiche client. */
export async function creditStatus(customerId: string, executor: Executor = getDb()): Promise<{ terms: CreditTerms; exposure: bigint; available: bigint | null } | null> {
  const terms = await customerCredit(executor, customerId);
  if (!terms) return null;
  const exposure = await creditExposure(executor, customerId);
  return { terms, exposure, available: terms.limit === null ? null : terms.limit > exposure ? terms.limit - exposure : 0n };
}

/** Vérifie, avant d'enregistrer une commande à crédit, que le client y a droit et que le plafond le permet. */
export async function assertCreditAvailable(tx: Transaction, customerId: string, amount: bigint): Promise<void> {
  if (!(await invoicesEnabled(tx))) {
    throw new AppError('CONFLICT', 'La vente à crédit demande des factures : activez la facturation dans Paramètres › Facturation.');
  }
  // Verrou du client : deux commandes simultanées ne dépassent pas ensemble le plafond.
  await tx.execute(sql`select 1 from customers where id = ${customerId} for update`);
  const problem = creditRefusal(await customerCredit(tx, customerId), await creditExposure(tx, customerId), amount, (v) => format(money(v)));
  if (problem) throw new AppError('CONFLICT', problem, { fieldErrors: { paymentMethod: problem } });
}

/**
 * Remise d'une commande à crédit non réglée : facture émise automatiquement (même quand c'est le livreur qui
 * valide la remise) et échéance fixée selon le délai de paiement du client.
 */
export async function invoiceCreditOrder(tx: Transaction, order: InvoicedOrder, actor: Actor): Promise<void> {
  const { id } = await issueOrderInvoice(tx, systemActor('vente-a-credit'), order);
  const days = paymentTerms(await customerCredit(tx, order.customerId));
  await saveFollowup(tx, actor, id, { dueDate: dayOf(new Date(Date.now() + days * 86_400_000)), note: `Vente à crédit : paiement à ${days} jours.` });
}

export interface CreditInvoice {
  id: string;
  number: string;
  paid: bigint;
  due: bigint;
  dueDate: string | null;
  overdue: boolean;
  note: string | null;
  remindersSent: number;
  lastReminderAt: Date | null;
}

/** Facture d'une vente à crédit remise, avec son solde et son échéance (null tant qu'elle n'est pas remise). */
export async function creditInvoiceOf(order: { id: string; paymentMethod: string }, executor: Executor = getDb()): Promise<CreditInvoice | null> {
  if (order.paymentMethod !== 'on_account') return null;
  const [invoice] = await executor.select({ id: invoices.id, number: invoices.number }).from(invoices).where(eq(invoices.orderId, order.id));
  if (!invoice) return null;
  const [balance, followup] = await Promise.all([invoiceBalance(executor, invoice.id), invoiceFollowup(executor, invoice.id)]);
  const dueDate = followup?.dueDate ?? null;
  return {
    ...invoice, paid: balance!.paid, due: balance!.due, dueDate, overdue: isOverdue(balance!.due, dueDate, dayOf(new Date())),
    note: followup?.note ?? null, remindersSent: followup?.remindersSent ?? 0, lastReminderAt: followup?.lastReminderAt ?? null,
  };
}

/**
 * Recalcule le paiement d'une commande à crédit à partir de sa facture (les règlements sont rattachés à la facture) :
 * montant payé et statut « payée » une fois le solde atteint.
 */
export async function syncOrderWithInvoice(tx: Transaction, invoiceId: string): Promise<void> {
  const [invoice] = await tx.select({ orderId: invoices.orderId }).from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice?.orderId) return;
  const balance = (await invoiceBalance(tx, invoiceId))!;
  const settled = balance.due <= 0n;
  await tx.update(orders).set({
    amountPaid: balance.paid, paymentStatus: settled ? 'paid' : 'unpaid', ...(settled ? { paidAt: new Date() } : {}),
  }).where(and(eq(orders.id, invoice.orderId), eq(orders.paymentMethod, 'on_account')));
}
