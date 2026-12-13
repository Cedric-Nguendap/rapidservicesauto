'use server';

import { z } from 'zod';
import { closeReturn, decideReturn, receiveReturn, refundReturn, requestReturn } from '@/modules/sales';
import { AppError } from '@/platform/errors';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const idSchema = z.object({ id: f.id() });

/** Champs « prefixe:identifiant » → quantités entières (vides ignorés). */
function quantities(form: FormData, prefix: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const [key, value] of form.entries()) {
    if (!key.startsWith(prefix) || typeof value !== 'string' || value.trim() === '') continue;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) throw new AppError('VALIDATION_FAILED', 'Quantités : nombres entiers attendus.');
    out.set(key.slice(prefix.length), n);
  }
  return out;
}

export async function createReturnAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { orderId, reason } = parseForm(z.object({ orderId: f.id(), reason: f.text(1000) }), form);
    const lines = [...quantities(form, 'qty:')].map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    const created = await requestReturn({ actor }, orderId, { reason, lines });
    return `Retour ${created.number} enregistré.`;
  });
}

export async function decideReturnAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, decision, note } = parseForm(idSchema.extend({ decision: z.enum(['approved', 'rejected']), note: f.optText(1000) }), form);
    await decideReturn(actor, id, decision, note);
    return decision === 'approved' ? 'Retour accepté : le client est prévenu.' : 'Retour refusé : le client est prévenu.';
  });
}

export async function receiveReturnAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id } = parseForm(idSchema, form);
    await receiveReturn(actor, id, quantities(form, 'restock:'));
    return 'Pièces réceptionnées.';
  });
}

export async function refundReturnAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, amount } = parseForm(idSchema.extend({ amount: f.amount() }), form);
    const result = await refundReturn(actor, id, amount);
    if (result.state === 'failed') throw new AppError('PRECONDITION_FAILED', result.message ?? 'Remboursement refusé.');
    return result.state === 'pending' ? 'Remboursement Mobile Money envoyé : confirmation en attente.' : 'Remboursement enregistré.';
  });
}

export async function closeReturnAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, resolution } = parseForm(idSchema.extend({ resolution: f.text(1000) }), form);
    await closeReturn(actor, id, resolution);
    return 'Retour clôturé.';
  });
}
