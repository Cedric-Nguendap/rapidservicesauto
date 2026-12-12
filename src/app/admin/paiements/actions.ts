'use server';

import { z } from 'zod';
import { resolveReconciliationItem } from '@/modules/payments';
import { reconcilePayments } from '@/modules/sales';
import { parseForm, type ActionState } from '@/platform/http/action';
import { parseLocalDateTime } from '@/platform/time';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function reconcileAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ from: f.text(10), to: f.text(10) }), form);
    const from = parseLocalDateTime(input.from);
    const to = parseLocalDateTime(input.to);
    if (!from || !to) return { ok: false, message: 'Dates invalides.' };
    const run = await reconcilePayments(actor, { from, to: new Date(to.getTime() + 86_400_000) });
    return `${run.checked} paiement(s) vérifié(s), ${run.fixed} mis à jour, ${run.issues} écart(s).`;
  });
}

export async function resolveItemAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), note: f.text(500) }), form);
    await resolveReconciliationItem(actor, input.id, input.note);
    return 'Écart marqué comme traité.';
  });
}
