'use server';

import { z } from 'zod';
import { addRequestNote, replyToRequest, updateRequest } from '@/modules/requests';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function updateRequestAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), status: z.enum(['new', 'in_progress', 'answered', 'closed']), assignedTo: f.optId() }), form);
    await updateRequest(actor, input.id, input);
    return 'Demande mise à jour.';
  });
}

export async function noteRequestAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), body: f.text(4000) }), form);
    await addRequestNote(actor, input.id, input.body);
    return 'Note ajoutée.';
  });
}

export async function replyRequestAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), message: f.text(1000) }), form);
    await replyToRequest(actor, input.id, input.message);
    return 'Réponse envoyée au client.';
  });
}
