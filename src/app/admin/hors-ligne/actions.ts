'use server';

import { z } from 'zod';
import { resolveOfflineConflict } from '@/modules/offline';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function applyConflictAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, kind } = parseForm(z.object({ id: f.id(), kind: z.enum(['retry', 'accept_prices']) }), form);
    const { reference } = await resolveOfflineConflict(actor, id, { kind });
    return reference ? `Saisie appliquée : ${reference}.` : 'Saisie appliquée.';
  });
}

export async function dismissConflictAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, reason } = parseForm(z.object({ id: f.id(), reason: f.text(300) }), form);
    await resolveOfflineConflict(actor, id, { kind: 'dismiss', reason });
    return 'Saisie classée sans suite.';
  });
}
