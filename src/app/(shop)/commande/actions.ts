'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getSessionUser } from '@/modules/identity/session';
import { activePaymentForInvoice, activePaymentForOrder } from '@/modules/payments';
import {
  cancelOrderAsCustomer, checkPayment, findOrderForTracking, FULFILLMENT_METHODS, getOrderForCustomer, ORDER_PAYMENT_METHODS, placeOrder, requestReturn, startOnlinePayment,
} from '@/modules/sales';
import { AppError } from '@/platform/errors';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f } from '@/platform/validation';
import { getCartOwner } from '../context';

const checkoutSchema = z.object({
  contactName: f.text(120), contactPhone: f.phone(), contactEmail: f.optEmail(),
  fulfillmentMethod: z.enum(FULFILLMENT_METHODS, { error: 'Choisissez un mode de réception' }),
  zoneId: f.optId(), recipientName: f.optText(120), phone: f.optPhone(), city: f.optText(80), district: f.optText(120), landmark: f.optText(200),
  street: f.optText(200), additionalInfo: f.optText(500), saveAddress: f.bool(),
  paymentMethod: z.enum(ORDER_PAYMENT_METHODS, { error: 'Choisissez un moyen de paiement' }),
  customerNote: f.optText(1000), terms: f.bool(),
});

export async function placeOrderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(checkoutSchema, form);
    if (!input.terms) throw new AppError('VALIDATION_FAILED', 'Acceptez les conditions générales de vente pour commander.', { fieldErrors: { terms: 'Obligatoire' } });
    await enforceRateLimit(`checkout:${await clientIp()}`, 20, 3600);
    const delivery = input.fulfillmentMethod === 'delivery';
    if (delivery && !input.city) throw new AppError('VALIDATION_FAILED', 'Indiquez la ville de livraison.', { fieldErrors: { city: 'Ville obligatoire' } });
    const user = await getSessionUser();
    const order = await placeOrder(await getCartOwner(), {
      contactName: input.contactName, contactPhone: input.contactPhone, contactEmail: input.contactEmail, fulfillmentMethod: input.fulfillmentMethod,
      zoneId: delivery ? input.zoneId : null, paymentMethod: input.paymentMethod, customerNote: input.customerNote, saveAddress: delivery && input.saveAddress,
      address: delivery ? {
        recipientName: input.recipientName ?? input.contactName, phone: input.phone ?? input.contactPhone, city: input.city!, district: input.district,
        landmark: input.landmark, street: input.street, additionalInfo: input.additionalInfo,
      } : null,
    }, { userId: user?.id ?? null });
    revalidatePath('/', 'layout');
    redirect(input.paymentMethod === 'mobile_money_online'
      ? `/commande/${order.number}/paiement?t=${order.token}`
      : `/commande/${order.number}?t=${order.token}&nouvelle=1`);
  });
}

export async function cancelMyOrderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ orderId: f.id(), token: f.optText(100) }), form);
    const user = await getSessionUser();
    const { customerId } = await getCartOwner();
    await cancelOrderAsCustomer(input.orderId, { customerId, token: input.token, userId: user?.id ?? null });
    revalidatePath('/', 'layout');
    return 'Commande annulée.';
  });
}

export async function startPaymentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ orderId: f.id(), token: f.optText(100), phone: f.text(30), operator: f.text(40) }), form);
    await enforceRateLimit(`pay:${await clientIp()}`, 15, 3600);
    const { customerId } = await getCartOwner();
    const result = await startOnlinePayment(input.orderId, { customerId, token: input.token }, { phone: input.phone, operator: input.operator });
    revalidatePath('/commande', 'layout');
    if (result.state === 'failed') throw new AppError('PRECONDITION_FAILED', `Paiement refusé : ${result.message}`);
    return 'Demande envoyée : validez le paiement sur votre téléphone.';
  });
}

/** Interrogé par la page d'attente : revérifie le paiement s'il est dû, puis renvoie l'état de la commande. */
export async function pollPaymentAction(number: string, token: string | null): Promise<'paid' | 'pending' | 'unpaid' | 'other'> {
  await enforceRateLimit(`poll:${await clientIp()}`, 240, 3600);
  const { customerId } = await getCartOwner();
  const order = await getOrderForCustomer(number, { customerId, token });
  if (!order) return 'other';
  // Vente à crédit : le paiement porte sur la facture, la commande suit son règlement.
  const active = order.credit ? await activePaymentForInvoice(order.credit.id) : await activePaymentForOrder(order.id);
  if (active && (!active.nextCheckAt || active.nextCheckAt <= new Date())) await checkPayment(active.id, 'customer').catch(() => undefined);
  const fresh = await getOrderForCustomer(number, { customerId, token });
  const status = fresh?.paymentStatus;
  if (fresh?.credit) return status === 'paid' ? 'paid' : (await activePaymentForInvoice(fresh.credit.id)) ? 'pending' : 'unpaid';
  return status === 'paid' || status === 'pending' || status === 'unpaid' ? status : 'other';
}

/** Demande de retour du client : quantités transmises en champs `qty:<orderItemId>`. */
export async function requestReturnAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ orderId: f.id(), orderNumber: f.text(30), token: f.optText(100), reason: f.text(1000) }), form);
    await enforceRateLimit(`return:${await clientIp()}`, 10, 3600);
    const lines = [...form.entries()]
      .filter(([key]) => key.startsWith('qty:'))
      .map(([key, value]) => ({ orderItemId: key.slice(4), quantity: Number(value) || 0 }))
      .filter((l) => l.quantity > 0);
    const { customerId } = await getCartOwner();
    const created = await requestReturn({ access: { customerId, token: input.token } }, input.orderId, { reason: input.reason, lines });
    revalidatePath('/commande', 'layout');
    const query = new URLSearchParams({ retour: created.number, ...(input.token ? { t: input.token } : {}) });
    redirect(`/commande/${encodeURIComponent(input.orderNumber)}?${query}`);
  });
}

export async function trackOrderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ number: f.text(30), phone: f.text(30) }), form);
    await enforceRateLimit(`track:${await clientIp()}`, 10, 3600);
    const found = await findOrderForTracking(input.number, input.phone);
    if (!found) throw new AppError('NOT_FOUND', 'Aucune commande ne correspond à ce numéro et ce téléphone.');
    redirect(`/commande/${found.number}?t=${found.token}`);
  });
}
