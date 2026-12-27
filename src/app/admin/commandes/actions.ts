'use server';

import { z } from 'zod';
import { listCustomers } from '@/modules/customers';
import { getActor } from '@/modules/identity/session';
import {
  assignDriver, cancelOrder, checkPayment, collectCreditOrderPayment, collectOrderPayment, creditStatus, requestOrderMobileMoney, DEFAULT_PAYMENT_TERMS_DAYS, completeDelivery, completePickup, dispatchOrder, failDelivery, invoiceOrder, markReadyForPickup, placeBackofficeOrder, refundOrder, searchSellableVariants, setOrderPurchaseOrder, startPreparing,
} from '@/modules/sales';
import { issueCreditNote } from '@/modules/billing';
import { fcfa } from '@/ui/display';
import { AppError } from '@/platform/errors';
import { can, requirePermission } from '@/platform/rbac';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const MANUAL = ['cash_counter', 'card_terminal', 'bank_transfer', 'other'] as const;
const orderId = z.object({ orderId: f.id() });

export async function orderStepAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ step: z.enum(['preparing', 'ready', 'dispatch']) }), form);
    if (input.step === 'preparing') await startPreparing(actor, input.orderId);
    if (input.step === 'ready') await markReadyForPickup(actor, input.orderId);
    if (input.step === 'dispatch') await dispatchOrder(actor, input.orderId);
    return { preparing: 'Commande en préparation.', ready: 'Commande prête : le client a reçu son code de retrait.', dispatch: 'Commande en livraison : le client a reçu son code de remise.' }[input.step];
  });
}

/** Encaissement au garage : tout le reste à payer, ou un acompte (montant saisi). Un reçu par paiement. */
export async function collectPaymentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ method: z.enum(MANUAL), amount: f.optAmount() }), form);
    const { amount, due } = await collectOrderPayment(actor, input.orderId, input.method, input.amount ?? null);
    return due > 0n ? `Acompte de ${fcfa(amount)} encaissé : reçu émis, reste ${fcfa(due)}.` : `Paiement de ${fcfa(amount)} encaissé : commande réglée.`;
  });
}

/** Demande de paiement Mobile Money envoyée au téléphone du client (solde ou acompte). */
export async function requestOrderMobileMoneyAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ phone: f.text(30), operator: f.text(40), amount: f.optAmount() }), form);
    const result = await requestOrderMobileMoney(actor, input.orderId, { phone: input.phone, operator: input.operator, amount: input.amount ?? null });
    if (result.state === 'failed') throw new AppError('PRECONDITION_FAILED', `Demande refusée par l’opérateur : ${result.message}`);
    return 'Demande envoyée : le client valide le paiement sur son téléphone. Le reçu sera émis à la confirmation.';
  });
}

export async function completePickupAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ code: f.text(10), collect: z.enum([...MANUAL, '']).optional().transform((v) => (v ? v : null)) }), form);
    await completePickup(actor, input.orderId, { code: input.code, collect: input.collect });
    return 'Commande remise au client.';
  });
}

export async function assignDriverAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ driverUserId: f.optId() }), form);
    await assignDriver(actor, input.orderId, input.driverUserId);
    return input.driverUserId ? 'Livreur affecté.' : 'Livreur retiré.';
  });
}

/** Vente à crédit remise : encaissement du solde ou d'un acompte, rattaché à la facture. */
export async function collectCreditOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ method: z.enum(MANUAL), amount: f.optAmount() }), form);
    const { amount, due } = await collectCreditOrderPayment(actor, input.orderId, input.method, input.amount ?? null);
    return due > 0n ? `Acompte de ${fcfa(amount)} encaissé : reçu émis, reste ${fcfa(due)}.` : `Paiement de ${fcfa(amount)} encaissé : facture réglée.`;
  });
}

export async function completeDeliveryAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ code: f.optText(10), collected: f.bool() }), form);
    await completeDelivery(actor, input.orderId, { code: input.code, collected: input.collected });
    return 'Livraison validée.';
  });
}

export async function failDeliveryAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ reason: f.text(300) }), form);
    await failDelivery(actor, input.orderId, input.reason);
    return 'Échec enregistré : la commande revient en préparation.';
  });
}

export async function refundOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ amount: f.amount(), reason: f.text(300) }), form);
    const result = await refundOrder(actor, input.orderId, { amount: input.amount, reason: input.reason });
    if (result.state === 'failed') return { ok: false, message: result.message ?? 'Remboursement refusé.' };
    return result.state === 'completed' ? `Remboursement ${result.reference} enregistré.` : `Remboursement ${result.reference} envoyé à l’opérateur.`;
  });
}

export async function checkPaymentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    requirePermission(actor, 'payments.read', 'payments.collect', 'orders.manage');
    const state = await checkPayment(parseForm(z.object({ paymentId: f.id() }), form).paymentId, 'staff');
    return { pending: 'Toujours en attente chez l’opérateur.', completed: 'Paiement confirmé.', failed: 'Paiement échoué.' }[state];
  });
}

export async function cancelOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ reason: f.text(300) }), form);
    await cancelOrder(actor, input.orderId, input.reason);
    return 'Commande annulée, stock libéré.';
  });
}

export async function invoiceOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await invoiceOrder(actor, parseForm(orderId, form).orderId);
    return 'Facture émise.';
  });
}

/** Numéro du bon de commande du client (professionnels), modifiable jusqu'à la facture. */
export async function orderPurchaseOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ purchaseOrderNumber: f.optText(60) }), form);
    await setOrderPurchaseOrder(actor, input.orderId, input.purchaseOrderNumber);
    return input.purchaseOrderNumber ? 'Bon de commande enregistré.' : 'Bon de commande retiré.';
  });
}

export async function creditNoteAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ invoiceId: f.id(), amount: f.amount(), reason: f.text(300) }), form);
    await issueCreditNote(actor, input.invoiceId, { amount: input.amount, reason: input.reason });
    return 'Avoir émis.';
  });
}

/* ---------- Commande saisie au back-office ---------- */

export async function searchVariantsForOrder(q: string) {
  const actor = await getActor();
  const rows = await searchSellableVariants(actor, String(q).slice(0, 100));
  return rows.map((r) => ({ ...r, price: r.price.toString() }));
}

export async function searchCustomersForOrder(q: string) {
  const actor = await getActor();
  requirePermission(actor, 'orders.manage');
  if (String(q).trim().length < 2) return [];
  const { rows } = await listCustomers(actor, { q: String(q).slice(0, 100), pageSize: 8 });
  // Reste à payer sur des factures : signalé au comptoir (uniquement pour qui voit les factures).
  const debts = can(actor, 'invoices.read');
  return Promise.all(rows.map(async (c) => {
    // Vente à crédit : proposée seulement aux clients autorisés, avec le montant encore disponible.
    const credit = c.creditAllowed ? await creditStatus(c.id) : null;
    return {
      id: c.id, name: c.companyName ?? c.name, phone: c.phone, email: c.email, debt: debts ? c.debt.toString() : '0',
      credit: credit ? { available: credit.available?.toString() ?? null, termsDays: credit.terms.termsDays ?? DEFAULT_PAYMENT_TERMS_DAYS } : null,
    };
  }));
}

const newOrderSchema = z.object({
  customerId: f.optId(),
  contactName: f.optText(120),
  contactPhone: f.optPhone(),
  contactEmail: f.optEmail(),
  lines: z.string().transform((raw, ctx) => {
    const parsed = z.array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(999) })).min(1).max(50).safeParse(JSON.parse(raw || '[]'));
    if (!parsed.success) {
      ctx.addIssue({ code: 'custom', message: 'Ajoutez au moins un article.' });
      return z.NEVER;
    }
    return parsed.data;
  }),
  paymentMethod: z.enum(['cash_counter', 'mobile_money_online', 'on_account']),
  collect: z.enum([...MANUAL, '']).optional().transform((v) => (v ? v : null)),
  collectAmount: f.optAmount(),
  handOver: f.bool(),
  note: f.optText(500),
  purchaseOrderNumber: f.optText(60),
});

export async function createBackofficeOrderAction(_: ActionState, form: FormData): Promise<ActionState> {
  let target = '';
  const result = await staffAction(async (actor) => {
    const input = parseForm(newOrderSchema, form);
    const order = await placeBackofficeOrder(actor, input);
    target = `/admin/commandes/${order.id}`;
    return `Commande ${order.number} enregistrée.`;
  });
  if (target) await redirectWithToast(target, result.message);
  return result;
}
