'use server';

import { z } from 'zod';
import { completeDelivery, dispatchOrder, failDelivery } from '@/modules/sales';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function departAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await dispatchOrder(actor, parseForm(z.object({ orderId: f.id() }), form).orderId);
    return 'Bonne route : le client a reçu son code de remise.';
  });
}

export async function deliveredAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ orderId: f.id(), code: f.optText(10), collected: f.bool() }), form);
    await completeDelivery(actor, input.orderId, { code: input.code, collected: input.collected });
    return 'Livraison validée.';
  });
}

export async function failedAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ orderId: f.id(), reason: f.text(300) }), form);
    await failDelivery(actor, input.orderId, input.reason);
    return 'Échec enregistré.';
  });
}
