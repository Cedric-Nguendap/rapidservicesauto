'use server';

import { z } from 'zod';
import { deleteRateRule, deleteZone, saveRateRule, saveZone } from '@/modules/fulfillment';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function saveZoneAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.optId(), name: f.text(80), description: f.optText(300), areas: f.optText(1000), isActive: f.bool(), position: f.optInt(0, 1000) }), form);
    await saveZone(actor, { ...input, position: input.position ?? 0 });
    return 'Zone enregistrée.';
  });
}

export async function saveRateRuleAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), zoneId: f.id(), ruleType: z.enum(['flat', 'by_weight', 'by_order_amount']), minWeightKg: f.optText(10), maxWeightKg: f.optText(10),
      minAmount: f.optAmount(), maxAmount: f.optAmount(), fee: f.amount(), freeAboveAmount: f.optAmount(), priority: f.optInt(0, 1000), isActive: f.bool(),
    }), form);
    const grams = (kg: string | null) => (kg ? Math.round(Number(kg.replace(',', '.')) * 1000) : null);
    await saveRateRule(actor, {
      id: input.id, zoneId: input.zoneId, ruleType: input.ruleType, minWeightG: grams(input.minWeightKg), maxWeightG: grams(input.maxWeightKg),
      minAmount: input.minAmount, maxAmount: input.maxAmount, fee: input.fee, freeAboveAmount: input.freeAboveAmount, priority: input.priority ?? 0, isActive: input.isActive,
    });
    return 'Tarif enregistré.';
  });
}

export async function deleteRateRuleAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await deleteRateRule(actor, parseForm(z.object({ id: f.id() }), form).id);
    return 'Tarif supprimé.';
  });
}

export async function deleteZoneAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteZone(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/livraisons/zones', message);
  });
}
