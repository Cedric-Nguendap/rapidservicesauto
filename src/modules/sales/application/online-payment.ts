import 'server-only';
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import { requirePaymentGateway, type ProviderCheck } from '@/integrations/pawapay';
import { applyInvoicePayment, checkCollectAmount, invoiceBalance, issueReceipt, notifyInvoicePaymentFailed } from '@/modules/billing';
import { invoices } from '@/modules/billing/infra/schema';
import { reverseOrderPoints } from '@/modules/engagement';
import { notify } from '@/modules/notifications';
import {
  ACTIVE_STATUSES, createOnlinePayment, createRefund, dueRefundIds, duePaymentIds, failureLabel, findPaymentByDeposit, findRefundByProviderId, getPayment,
  getRefund, listOperators, lockPayment, lockRefund, nextCheckDelayMs, recordPaymentEvent, refundedForPayments, toMsisdn,
} from '@/modules/payments';
import { paymentReconciliations, payments, reconciliationItems, refunds } from '@/modules/payments/infra/schema';
import { raiseAlert } from '@/platform/alerts';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { logger } from '@/platform/logger';
import { requirePermission, systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { safeEqual } from '@/platform/security/tokens';
import { getSetting } from '@/platform/settings';
import { orders } from '../infra/schema';
import { formatAmount, orderAccessToken, orderUrl, paymentUrl } from './checkout';
import { lockOrder, orderDue, transition } from './orders';
import { syncOrderWithInvoice } from './credit';

type Payment = typeof payments.$inferSelect;
type Refund = typeof refunds.$inferSelect;
const webhook: Actor = { ...systemActor('payments'), permissions: new Set() };

const pgCode = (error: unknown) => (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;

/**
 * Le client lance (ou relance) le paiement Mobile Money de sa commande.
 * Le montant vient toujours de la commande ; un seul paiement actif à la fois.
 */
export async function startOnlinePayment(orderId: string, access: { customerId: string | null; token: string | null }, input: { phone: string; operator: string }) {
  const credit = await creditInvoiceFor(orderId, access);
  if (credit) return startInvoicePayment(credit.invoiceId, { ...input, url: credit.url });
  const msisdn = await checkPayer(input);

  let payment: Payment;
  let order: typeof orders.$inferSelect;
  try {
    ({ payment, order } = await getDb().transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      const allowed = (access.customerId && order.customerId === access.customerId) || (access.token && safeEqual(orderAccessToken(order.id), access.token));
      if (!allowed) throw new AppError('NOT_FOUND', 'Commande introuvable.');
      // Paiement en ligne choisi à la commande, ou solde après un acompte versé au garage.
      if (order.paymentMethod !== 'mobile_money_online' && order.amountPaid === 0n) throw new AppError('PRECONDITION_FAILED', 'Cette commande se règle au garage ou à la livraison.');
      const payment = await beginOrderDeposit(tx, order, { msisdn, operator: input.operator, amount: orderDue(order) });
      return { payment, order };
    }));
  } catch (error) {
    if (pgCode(error) === '23505') throw new AppError('CONFLICT', 'Un paiement est déjà en cours pour cette commande.');
    throw error;
  }

  return submitDeposit(payment, msisdn, input.operator, order.number);
}

/** Statuts où une commande peut encore être réglée en ligne (avant la remise). */
const PAYABLE_STATUSES = ['pending_payment', 'confirmed', 'preparing', 'ready_for_pickup', 'shipped'];

/**
 * Enregistre un paiement Mobile Money d'une commande (client ou personnel) : un seul actif à la fois, montant
 * compris entre 1 FCFA et le reste à payer. La réservation est prolongée le temps de la validation.
 */
async function beginOrderDeposit(tx: Transaction, order: typeof orders.$inferSelect, input: { msisdn: string; operator: string; amount: bigint; requestedBy?: string | null }) {
  if (order.paymentStatus === 'pending') throw new AppError('CONFLICT', 'Un paiement est déjà en cours : validez-le sur votre téléphone.');
  if (order.paymentStatus !== 'unpaid' || !PAYABLE_STATUSES.includes(order.status)) throw new AppError('PRECONDITION_FAILED', 'Cette commande n’attend plus de paiement.');
  const problem = checkCollectAmount(input.amount, orderDue(order));
  if (problem) throw new AppError('VALIDATION_FAILED', problem, { fieldErrors: { amount: problem } });
  const payment = await createOnlinePayment(tx, {
    orderId: order.id, customerId: order.customerId, amount: input.amount, msisdn: input.msisdn, operator: input.operator,
    metadata: input.requestedBy ? { requestedBy: input.requestedBy } : undefined,
  });
  const minutes = await getSetting('stock.online_payment_reservation_minutes', tx);
  const until = minutes ? new Date(Date.now() + minutes * 60_000) : null;
  await tx.update(orders).set({
    paymentStatus: 'pending', reservedUntil: order.reservedUntil && until && until > order.reservedUntil ? until : order.reservedUntil,
  }).where(eq(orders.id, order.id));
  await recordPaymentEvent(tx, { paymentId: payment.id, kind: 'initiate_request', dedupeKey: `initiate:${payment.id}`, payload: { amount: payment.amount, operator: input.operator, msisdn: input.msisdn } });
  return payment;
}

/**
 * Le personnel envoie une demande de paiement Mobile Money au téléphone du client (au comptoir, par téléphone) :
 * tout le reste à payer ou un acompte. Le client valide avec son code secret ; reçu émis à la confirmation.
 * Vente à crédit remise : la demande porte sur sa facture.
 */
export async function requestOrderMobileMoney(actor: Actor, orderId: string, input: { phone: string; operator: string; amount: bigint | null }) {
  requirePermission(actor, 'payments.collect');
  const msisdn = await checkPayer(input);
  const [current] = await getDb().select().from(orders).where(eq(orders.id, orderId));
  if (!current) throw new AppError('NOT_FOUND', 'Commande introuvable.');
  if (current.paymentMethod === 'on_account') {
    const [invoice] = await getDb().select({ id: invoices.id }).from(invoices).where(eq(invoices.orderId, current.id));
    if (invoice) return requestInvoiceMobileMoney(actor, invoice.id, { ...input, url: orderUrl(current.number, current.id) });
  }
  let payment: Payment;
  let order: typeof orders.$inferSelect;
  try {
    ({ payment, order } = await getDb().transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      const due = orderDue(order);
      if (order.paymentMethod === 'on_account' && input.amount !== null && input.amount !== due) {
        throw new AppError('VALIDATION_FAILED', 'Vente à crédit : un acompte se règle sur la facture, après la remise.', { fieldErrors: { amount: 'Montant total attendu' } });
      }
      const payment = await beginOrderDeposit(tx, order, { msisdn, operator: input.operator, amount: input.amount ?? due, requestedBy: actor.userId });
      await recordAudit(tx, {
        actor: toAuditActor(actor), action: 'order.mobile_money_requested', entityType: 'order', entityId: order.id,
        after: { amount: payment.amount.toString(), operator: input.operator, reference: payment.reference },
      });
      return { payment, order };
    }));
  } catch (error) {
    if (pgCode(error) === '23505') throw new AppError('CONFLICT', 'Un paiement est déjà en cours pour cette commande.');
    throw error;
  }
  return submitDeposit(payment, msisdn, input.operator, order.number);
}

/** Demande de paiement Mobile Money du personnel pour une facture d'atelier (ou de vente à crédit) : solde ou acompte. */
export async function requestInvoiceMobileMoney(actor: Actor, invoiceId: string, input: { phone: string; operator: string; amount: bigint | null; url: string }) {
  requirePermission(actor, 'payments.collect');
  return startInvoicePayment(invoiceId, { ...input, requestedBy: actor.userId });
}

/** Validation commune du numéro et de l'opérateur choisis par le client. */
async function checkPayer(input: { phone: string; operator: string }): Promise<string> {
  const msisdn = toMsisdn(input.phone);
  if (!msisdn) throw new AppError('VALIDATION_FAILED', 'Numéro Mobile Money invalide.', { fieldErrors: { phone: 'Numéro gabonais à 8 chiffres attendu' } });
  const operators = await listOperators();
  if (!operators.some((o) => o.code === input.operator)) throw new AppError('VALIDATION_FAILED', 'Choisissez votre opérateur.', { fieldErrors: { operator: 'Opérateur indisponible' } });
  return msisdn;
}

/** Envoie la demande au prestataire, une fois le paiement enregistré. Une issue incertaine est tranchée par la vérification planifiée. */
async function submitDeposit(payment: Payment, msisdn: string, operator: string, reference: string) {
  try {
    const result = await (await requirePaymentGateway()).initiateDeposit({
      depositId: payment.providerTransactionId!, amount: payment.amount, currency: payment.currency, msisdn, operator, reference,
    });
    await recordPaymentEvent(getDb(), { paymentId: payment.id, kind: 'initiate_response', providerStatus: result.outcome, payload: result, dedupeKey: `initiate-response:${payment.id}` });
    if (result.outcome === 'rejected') {
      await settlePayment(payment.id, { found: true, state: 'failed', failureCode: result.failureCode, failureMessage: result.failureMessage });
      return { paymentId: payment.id, state: 'failed' as const, message: failureLabel(result.failureCode) };
    }
    await getDb().update(payments).set({ status: 'submitted', nextCheckAt: new Date(Date.now() + 10_000) })
      .where(and(eq(payments.id, payment.id), eq(payments.status, 'initiated')));
  } catch (error) {
    // Issue inconnue (réseau, erreur serveur) : la vérification planifiée tranchera, sans recréer de paiement.
    logger.warn('Initiation PawaPay sans réponse claire', { paymentId: payment.id, error: (error as Error).message });
    await recordPaymentEvent(getDb(), { paymentId: payment.id, kind: 'initiate_response', dedupeKey: `initiate-response:${payment.id}`, error: (error as Error).message });
  }
  return { paymentId: payment.id, state: 'pending' as const, message: null };
}

/**
 * Paiement Mobile Money du solde d'une facture d'atelier ou d'une vente à crédit. L'appelant a vérifié que le client y a accès ;
 * `url` est son lien de suivi, repris dans les messages de confirmation ou d'échec.
 */
export async function startInvoicePayment(invoiceId: string, input: { phone: string; operator: string; url: string; amount?: bigint | null; requestedBy?: string | null }) {
  const msisdn = await checkPayer(input);
  let payment: Payment;
  let number: string;
  try {
    ({ payment, number } = await getDb().transaction(async (tx) => {
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
      if (!invoice || (!invoice.interventionId && !invoice.orderId)) throw new AppError('NOT_FOUND', 'Facture introuvable.');
      const { due } = (await invoiceBalance(tx, invoice.id))!;
      if (due <= 0n) throw new AppError('PRECONDITION_FAILED', 'Cette facture est déjà réglée.');
      const amount = input.amount ?? due;
      const problem = checkCollectAmount(amount, due);
      if (problem) throw new AppError('VALIDATION_FAILED', problem, { fieldErrors: { amount: problem } });
      const payment = await createOnlinePayment(tx, {
        invoiceId: invoice.id, customerId: invoice.customerId, amount, msisdn, operator: input.operator,
        metadata: { url: input.url, ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}) },
      });
      await recordPaymentEvent(tx, { paymentId: payment.id, kind: 'initiate_request', dedupeKey: `initiate:${payment.id}`, payload: { amount: payment.amount, operator: input.operator, msisdn } });
      return { payment, number: invoice.number };
    }));
  } catch (error) {
    if (pgCode(error) === '23505') throw new AppError('CONFLICT', 'Un paiement est déjà en cours : validez-le sur votre téléphone.');
    throw error;
  }
  return submitDeposit(payment, msisdn, input.operator, number);
}

/**
 * Vente à crédit déjà remise : le client règle le solde de sa facture (null pour une commande ordinaire).
 * L'accès est vérifié comme pour la commande : compte propriétaire ou lien signé.
 */
async function creditInvoiceFor(orderId: string, access: { customerId: string | null; token: string | null }) {
  const [order] = await getDb().select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.paymentMethod !== 'on_account') return null;
  const allowed = (access.customerId && order.customerId === access.customerId) || (access.token && safeEqual(orderAccessToken(order.id), access.token));
  if (!allowed) throw new AppError('NOT_FOUND', 'Commande introuvable.');
  const [invoice] = await getDb().select({ id: invoices.id }).from(invoices).where(eq(invoices.orderId, order.id));
  if (!invoice) throw new AppError('PRECONDITION_FAILED', 'Paiement différé : vous pourrez régler la facture une fois la commande remise.');
  return { invoiceId: invoice.id, url: orderUrl(order.number, order.id) };
}

async function applyPaymentToOrder(tx: Transaction, payment: Payment): Promise<void> {
  if (!payment.orderId) {
    await applyInvoicePayment(tx, payment);
    // Facture d'une vente à crédit : la commande suit son règlement.
    if (payment.invoiceId) await syncOrderWithInvoice(tx, payment.invoiceId);
    return;
  }
  const order = await lockOrder(tx, payment.orderId);
  const amountPaid = order.amountPaid + payment.amount;
  const paid = amountPaid >= order.grandTotal;
  // Acompte ou solde : la réservation n'expire plus, le client s'est engagé.
  await tx.update(orders).set({ amountPaid, paymentStatus: paid ? 'paid' : 'unpaid', reservedUntil: null, ...(paid ? { paidAt: new Date() } : {}) }).where(eq(orders.id, order.id));
  order.paymentStatus = paid ? 'paid' : 'unpaid';
  const receiptId = await issueReceipt(tx, {
    paymentId: payment.id, paymentReference: payment.reference, orderId: order.id, orderNumber: order.number, customerId: order.customerId,
    payerName: order.contactName, amount: payment.amount, methodLabel: `Mobile Money${payment.providerChannel ? ` (${payment.providerChannel})` : ''}`, providerReference: payment.providerTransactionId,
    balance: { total: order.grandTotal, paidBefore: order.amountPaid },
  });
  await recordAudit(tx, { actor: { type: 'webhook', source: 'pawapay' }, action: 'order.payment_received', entityType: 'order', entityId: order.id, after: { amount: payment.amount.toString(), reference: payment.reference } });
  if (order.status === 'cancelled') {
    logger.error('Paiement reçu pour une commande annulée : remboursement à prévoir', { orderId: order.id, paymentId: payment.id });
  } else if (order.status === 'pending_payment') {
    await transition(tx, order, 'confirmed', webhook, paid ? 'Paiement Mobile Money confirmé' : 'Acompte Mobile Money confirmé');
  }
  await notify(tx, {
    event: 'payment.succeeded', to: { email: order.contactEmail, phone: order.contactPhone, customerId: order.customerId }, dedupeKey: `payment:${payment.id}:succeeded`,
    attachment: { kind: 'receipt', id: receiptId },
    data: { name: order.contactName, number: order.number, amount: formatAmount(payment.amount), url: orderUrl(order.number, order.id) },
  });
}

/**
 * Applique un statut RELU chez le prestataire. Effet unique : un paiement déjà finalisé n'est jamais modifié.
 * Renvoie l'état final ou « pending ».
 */
/** Prévient le personnel qu'un paiement Mobile Money vient d'aboutir. */
async function alertPaymentReceived(tx: Transaction, payment: { amount: bigint; orderId: string | null; invoiceId: string | null }) {
  const [order] = payment.orderId ? await tx.select({ id: orders.id, number: orders.number, name: orders.contactName }).from(orders).where(eq(orders.id, payment.orderId)) : [];
  const [invoice] = !order && payment.invoiceId ? await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, payment.invoiceId)) : [];
  await raiseAlert(tx, {
    kind: 'payment', permission: 'payments.read',
    title: `Paiement reçu · ${formatAmount(payment.amount)}`,
    body: order ? `Commande ${order.number} · ${order.name}` : invoice ? `Facture ${invoice.number}` : 'Mobile Money',
    url: order ? `/admin/commandes/${order.id}` : '/admin/paiements',
  });
}

export async function settlePayment(paymentId: string, check: ProviderCheck): Promise<'pending' | 'completed' | 'failed'> {
  return getDb().transaction(async (tx) => {
    const payment = await lockPayment(tx, paymentId);
    if (!payment) throw new AppError('NOT_FOUND', 'Paiement introuvable.');
    if (!(ACTIVE_STATUSES as readonly string[]).includes(payment.status)) return payment.status === 'completed' ? 'completed' : 'failed';
    const age = Date.now() - payment.createdAt.getTime();

    if (check.found && check.state === 'completed') {
      const reported = check.amount ? Number(check.amount) : null;
      if (reported !== null && BigInt(Math.round(reported)) !== payment.amount) {
        // Montant différent : on ne valide rien automatiquement, le rapprochement le signalera.
        await tx.update(payments).set({ status: 'pending', failureCode: 'AMOUNT_MISMATCH', failureMessage: `Montant opérateur : ${check.amount}`, nextCheckAt: null }).where(eq(payments.id, payment.id));
        logger.error('Montant PawaPay différent du paiement', { paymentId: payment.id });
        return 'pending';
      }
      await tx.update(payments).set({ status: 'completed', completedAt: new Date(), nextCheckAt: null, lastCheckedAt: new Date(), failureCode: null, failureMessage: null }).where(eq(payments.id, payment.id));
      await applyPaymentToOrder(tx, payment);
      await alertPaymentReceived(tx, payment);
      return 'completed';
    }

    const notFoundTooLong = !check.found && age > 10 * 60_000;
    if ((check.found && check.state === 'failed') || notFoundTooLong) {
      const failureCode = check.failureCode ?? (notFoundTooLong ? 'NOT_FOUND' : 'UNKNOWN_ERROR');
      await tx.update(payments).set({ status: 'failed', failureCode, failureMessage: check.failureMessage ?? null, nextCheckAt: null, lastCheckedAt: new Date() }).where(eq(payments.id, payment.id));
      if (payment.invoiceId) await notifyInvoicePaymentFailed(tx, payment, failureCode);
      if (payment.orderId) {
        const order = await lockOrder(tx, payment.orderId);
        if (order.paymentStatus === 'pending') await tx.update(orders).set({ paymentStatus: 'unpaid' }).where(eq(orders.id, order.id));
        await notify(tx, {
          event: 'payment.failed', to: { email: order.contactEmail, phone: order.contactPhone, customerId: order.customerId }, dedupeKey: `payment:${payment.id}:failed`,
          data: { name: order.contactName, number: order.number, reason: failureLabel(failureCode), url: paymentUrl(order.number, order.id) },
        });
      }
      return 'failed';
    }

    const delay = nextCheckDelayMs(age);
    await tx.update(payments).set({ status: check.found ? 'pending' : payment.status, lastCheckedAt: new Date(), nextCheckAt: delay ? new Date(Date.now() + delay) : null }).where(eq(payments.id, payment.id));
    return 'pending';
  });
}

/** Relit le paiement chez le prestataire, puis applique le résultat. */
export async function checkPayment(paymentId: string, source: 'poll' | 'callback' | 'customer' | 'staff' = 'poll') {
  const payment = await getPayment(paymentId);
  if (!payment || payment.provider !== 'pawapay') throw new AppError('NOT_FOUND', 'Paiement introuvable.');
  if (!(ACTIVE_STATUSES as readonly string[]).includes(payment.status)) return payment.status === 'completed' ? 'completed' : 'failed';
  const check = await (await requirePaymentGateway()).checkDeposit(payment.providerTransactionId!, { msisdn: payment.payerMsisdn ?? '', amount: payment.amount });
  await recordPaymentEvent(getDb(), { paymentId, kind: 'status_check', providerStatus: check.rawStatus ?? (check.found ? null : 'NOT_FOUND'), payload: { source, ...check }, dedupeKey: `check:${paymentId}:${crypto.randomUUID()}` });
  return settlePayment(paymentId, check);
}

/**
 * Callback PawaPay : simple déclencheur. Le contenu est journalisé puis le statut est RELU par l'API
 * avant toute mise à jour : un faux callback ne peut rien valider.
 */
export async function handleProviderCallback(body: unknown): Promise<void> {
  const data = (body ?? {}) as { depositId?: string; refundId?: string; status?: string };
  if (data.depositId) {
    const payment = await findPaymentByDeposit(data.depositId);
    const fresh = await recordPaymentEvent(getDb(), { paymentId: payment?.id, kind: 'callback', providerStatus: data.status, payload: body, dedupeKey: `callback:deposit:${data.depositId}:${data.status ?? '?'}` });
    if (payment && fresh) await checkPayment(payment.id, 'callback');
  } else if (data.refundId) {
    const refund = await findRefundByProviderId(data.refundId);
    const fresh = await recordPaymentEvent(getDb(), { refundId: refund?.id, kind: 'callback', providerStatus: data.status, payload: body, dedupeKey: `callback:refund:${data.refundId}:${data.status ?? '?'}` });
    if (refund && fresh) await checkRefund(refund.id);
  }
}

/** Tâche planifiée : vérifie les paiements et remboursements en attente (callback perdu). */
export async function checkDuePayments(): Promise<number> {
  let n = 0;
  for (const id of await duePaymentIds()) {
    await checkPayment(id).then(() => n++).catch((error: unknown) => logger.error('Vérification de paiement impossible', { paymentId: id, error: (error as Error).message }));
  }
  for (const id of await dueRefundIds()) {
    await checkRefund(id).then(() => n++).catch((error: unknown) => logger.error('Vérification de remboursement impossible', { refundId: id, error: (error as Error).message }));
  }
  return n;
}

/* ---------------------------------------------------------------- Remboursements */

async function applyRefundToOrder(tx: Transaction, refund: Refund): Promise<void> {
  const [payment] = await tx.select().from(payments).where(eq(payments.id, refund.paymentId));
  if (!payment?.orderId) return;
  const order = await lockOrder(tx, payment.orderId);
  const amountRefunded = order.amountRefunded + refund.amount;
  await tx.update(orders).set({ amountRefunded, paymentStatus: amountRefunded >= order.amountPaid ? 'refunded' : 'partially_refunded' }).where(eq(orders.id, order.id));
  // Les points gagnés sur la part remboursée sont retirés (une fois par remboursement).
  await reverseOrderPoints(tx, order, refund.amount, refund.id);
  await notify(tx, {
    event: 'payment.refunded', to: { email: order.contactEmail, phone: order.contactPhone, customerId: order.customerId }, dedupeKey: `refund:${refund.id}:completed`,
    data: { name: order.contactName, number: order.number, amount: formatAmount(refund.amount) },
  });
}

/**
 * Remboursement d'une commande payée. Mobile Money : via PawaPay sur le paiement d'origine ;
 * paiement en espèces ou carte : l'argent est rendu au comptoir et le remboursement est enregistré tel quel.
 */
export async function refundOrder(actor: Actor, orderId: string, input: { amount: bigint; reason: string }): Promise<{ reference: string; state: 'completed' | 'pending' | 'failed'; message?: string }> {
  requirePermission(actor, 'payments.manage');
  if (input.amount <= 0n) throw new AppError('VALIDATION_FAILED', 'Montant invalide.', { fieldErrors: { amount: 'Montant invalide' } });
  const refund = await getDb().transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const paid = await tx.select().from(payments).where(and(eq(payments.orderId, order.id), eq(payments.status, 'completed'))).orderBy(payments.createdAt);
    const already = await refundedForPayments(tx, paid.map((p) => p.id));
    const source = paid.find((p) => p.amount - (already.get(p.id) ?? 0n) >= input.amount);
    const refundable = paid.reduce((s, p) => s + p.amount - (already.get(p.id) ?? 0n), 0n);
    if (!source) {
      throw new AppError('VALIDATION_FAILED', refundable > 0n ? `Remboursable sur un seul paiement : ${formatAmount(refundable)} au plus.` : 'Aucun paiement à rembourser.', { fieldErrors: { amount: 'Montant trop élevé' } });
    }
    const online = source.provider === 'pawapay';
    const refund = await createRefund(tx, { paymentId: source.id, amount: input.amount, reason: input.reason, requestedBy: actor.userId, online });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'order.refund_requested', entityType: 'order', entityId: order.id, after: { amount: input.amount.toString(), reference: refund.reference, online }, reason: input.reason });
    if (!online) await applyRefundToOrder(tx, refund);
    return { refund, source };
  });
  if (refund.source.provider !== 'pawapay') return { reference: refund.refund.reference, state: 'completed' };

  try {
    const result = await (await requirePaymentGateway()).initiateRefund({
      refundId: refund.refund.providerRefundId!, depositId: refund.source.providerTransactionId!, amount: refund.refund.amount, currency: refund.refund.currency, reference: refund.refund.reference,
    });
    await recordPaymentEvent(getDb(), { refundId: refund.refund.id, paymentId: refund.source.id, kind: 'refund_response', providerStatus: result.outcome, payload: result, dedupeKey: `refund-response:${refund.refund.id}` });
    if (result.outcome === 'rejected') {
      await getDb().update(refunds).set({ status: 'rejected', failureCode: result.failureCode ?? null, failureMessage: result.failureMessage ?? null }).where(eq(refunds.id, refund.refund.id));
      return { reference: refund.refund.reference, state: 'failed', message: `Refusé par l’opérateur (${result.failureCode ?? 'motif inconnu'}).` };
    }
  } catch (error) {
    logger.warn('Remboursement PawaPay sans réponse claire', { refundId: refund.refund.id, error: (error as Error).message });
  }
  await getDb().update(refunds).set({ status: 'submitted', nextCheckAt: new Date(Date.now() + 15_000) }).where(and(eq(refunds.id, refund.refund.id), eq(refunds.status, 'requested')));
  return { reference: refund.refund.reference, state: 'pending' };
}

export async function checkRefund(refundId: string): Promise<'pending' | 'completed' | 'failed'> {
  const refund = await getRefund(refundId);
  if (!refund?.providerRefundId) throw new AppError('NOT_FOUND', 'Remboursement introuvable.');
  if (refund.status !== 'submitted' && refund.status !== 'requested') return refund.status === 'completed' ? 'completed' : 'failed';
  const payment = await getPayment(refund.paymentId);
  const check = await (await requirePaymentGateway()).checkRefund(refund.providerRefundId, { msisdn: payment?.payerMsisdn ?? '', amount: refund.amount });
  await recordPaymentEvent(getDb(), { refundId, paymentId: refund.paymentId, kind: 'refund_check', providerStatus: check.rawStatus ?? null, payload: check, dedupeKey: `refund-check:${refundId}:${crypto.randomUUID()}` });
  return getDb().transaction(async (tx) => {
    const locked = await lockRefund(tx, refundId);
    if (!locked || (locked.status !== 'submitted' && locked.status !== 'requested')) return locked?.status === 'completed' ? 'completed' : 'failed';
    if (check.found && check.state === 'completed') {
      await tx.update(refunds).set({ status: 'completed', completedAt: new Date(), nextCheckAt: null }).where(eq(refunds.id, refundId));
      await applyRefundToOrder(tx, locked);
      return 'completed';
    }
    if (check.found && check.state === 'failed') {
      await tx.update(refunds).set({ status: 'failed', failureCode: check.failureCode ?? null, failureMessage: check.failureMessage ?? null, nextCheckAt: null }).where(eq(refunds.id, refundId));
      return 'failed';
    }
    const delay = nextCheckDelayMs(Date.now() - locked.createdAt.getTime());
    await tx.update(refunds).set({ nextCheckAt: delay ? new Date(Date.now() + delay) : null }).where(eq(refunds.id, refundId));
    return 'pending';
  });
}

/* ---------------------------------------------------------------- Rapprochement */

/**
 * Compare nos paiements Mobile Money d'une période aux statuts de PawaPay.
 * Les paiements encore en attente sont mis à jour ; les vrais écarts sont listés pour le back-office.
 */
export async function reconcilePayments(actor: Actor, period: { from: Date; to: Date }) {
  requirePermission(actor, 'payments.manage');
  const list = await getDb().select().from(payments)
    .where(and(eq(payments.provider, 'pawapay'), gte(payments.createdAt, period.from), lt(payments.createdAt, period.to)));
  const issues: { paymentId: string; issue: (typeof reconciliationItems.$inferInsert)['issue']; detail: string }[] = [];
  let fixed = 0;
  for (const payment of list) {
    try {
      const check = await (await requirePaymentGateway()).checkDeposit(payment.providerTransactionId!, { msisdn: payment.payerMsisdn ?? '', amount: payment.amount });
      await recordPaymentEvent(getDb(), { paymentId: payment.id, kind: 'reconciliation', providerStatus: check.rawStatus ?? (check.found ? null : 'NOT_FOUND'), payload: check, dedupeKey: `reconcile:${payment.id}:${crypto.randomUUID()}` });
      if ((ACTIVE_STATUSES as readonly string[]).includes(payment.status) && payment.failureCode !== 'AMOUNT_MISMATCH') {
        const state = await settlePayment(payment.id, check);
        if (state !== 'pending') fixed++;
        else if (Date.now() - payment.createdAt.getTime() > 24 * 3_600_000) issues.push({ paymentId: payment.id, issue: 'stuck', detail: `Statut opérateur : ${check.rawStatus ?? 'introuvable'}` });
        continue;
      }
      if (!check.found) {
        if (payment.status !== 'failed') issues.push({ paymentId: payment.id, issue: 'missing_provider', detail: `Statut local : ${payment.status}` });
        continue;
      }
      const local = payment.status === 'completed' ? 'completed' : payment.status === 'failed' ? 'failed' : 'pending';
      if (check.state !== 'pending' && check.state !== local) issues.push({ paymentId: payment.id, issue: 'status_mismatch', detail: `Local : ${payment.status} · opérateur : ${check.rawStatus}` });
      else if (check.state === 'completed' && check.amount && BigInt(Math.round(Number(check.amount))) !== payment.amount) {
        issues.push({ paymentId: payment.id, issue: 'amount_mismatch', detail: `Local : ${payment.amount} · opérateur : ${check.amount}` });
      }
    } catch (error) {
      logger.error('Rapprochement : vérification impossible', { paymentId: payment.id, error: (error as Error).message });
    }
  }
  return getDb().transaction(async (tx) => {
    const [run] = await tx.insert(paymentReconciliations).values({
      provider: 'pawapay', periodStart: period.from, periodEnd: period.to, checked: list.length, fixed, issues: issues.length, createdBy: actor.userId,
    }).returning();
    if (issues.length) {
      // Un écart déjà ouvert sur le même paiement n'est pas recréé.
      const open = new Set((await tx.select({ paymentId: reconciliationItems.paymentId, issue: reconciliationItems.issue }).from(reconciliationItems)
        .where(and(inArray(reconciliationItems.paymentId, issues.map((i) => i.paymentId))))).map((r) => `${r.paymentId}:${r.issue}`));
      const fresh = issues.filter((i) => !open.has(`${i.paymentId}:${i.issue}`));
      if (fresh.length) await tx.insert(reconciliationItems).values(fresh.map((i) => ({ ...i, reconciliationId: run!.id })));
    }
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'payment.reconciled', entityType: 'payment_reconciliation', entityId: run!.id, after: { checked: list.length, fixed, issues: issues.length } });
    return run!;
  });
}
