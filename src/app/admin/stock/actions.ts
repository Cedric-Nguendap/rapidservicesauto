'use server';

import { z } from 'zod';
import { adjustStock, saveCount, startCount } from '@/modules/inventory';
import { formToObject, parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function adjustStockAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      variantId: f.id(), requestId: f.id(), type: z.enum(['initial', 'adjustment', 'supplier_return']),
      direction: z.enum(['in', 'out']), quantity: f.int(1, 100_000), reason: f.text(300), unitCost: f.optAmount(),
    }), form);
    await adjustStock(actor, { ...input, quantity: input.direction === 'in' ? input.quantity : -input.quantity });
    return 'Stock mis à jour.';
  });
}

export async function startCountAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { categoryId } = parseForm(z.object({ categoryId: f.optId() }), form);
    await redirectWithToast(`/admin/stock/inventaires/${await startCount(actor, categoryId)}`, 'Inventaire démarré.');
  });
}

export async function saveCountAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const raw = formToObject(form);
    const counted: Record<string, number | null> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!key.startsWith('line_')) continue;
      counted[key.slice(5)] = value === undefined ? null : z.coerce.number().int().min(0).parse(value);
    }
    const finish = raw.finish === '1';
    await saveCount(actor, String(raw.id), counted, finish);
    return finish ? 'Inventaire validé : les écarts sont appliqués.' : 'Comptage enregistré.';
  });
}
