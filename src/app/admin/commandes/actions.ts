'use server';

import { z } from 'zod';
import {
  assignDriver, cancelOrder, checkPayment, collectPayment, completeDelivery, completePickup, dispatchOrder, failDelivery, invoiceOrder, markReadyForPickup, refundOrder, startPreparing,
} from '@/modules/sales';
import { issueCreditNote } from '@/modules/billing';
import { requirePermission } from '@/platform/rbac';
import { parseForm, type ActionState } from '@/platform/http/action';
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

export async function collectPaymentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ method: z.enum(MANUAL) }), form);
    await collectPayment(actor, input.orderId, input.method);
    return 'Paiement enregistré.';
  });
}

export async function completePickupAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(orderId.extend({ code: f.text(10), collect: z.enum(MANUAL).optional() }), form);
    await completePickup(actor, input.orderId, { code: input.code, collect: input.collect ?? null });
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
    requirePermission(actor, 'payments.read', 'orders.manage');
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

export async function creditNoteAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ invoiceId: f.id(), amount: f.amount(), reason: f.text(300) }), form);
    await issueCreditNote(actor, input.invoiceId, { amount: input.amount, reason: input.reason });
    return 'Avoir émis.';
  });
}
