'use server';

import { z } from 'zod';
import { saveEngine, saveMake, saveModel } from '@/modules/vehicles';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function saveMakeAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await saveMake(actor, parseForm(z.object({ id: f.optId(), name: f.text(60), isActive: f.bool() }), form));
    return 'Marque enregistrée.';
  });
}

export async function saveModelAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await saveModel(actor, parseForm(z.object({ id: f.optId(), makeId: f.id(), name: f.text(60), isActive: f.bool() }), form));
    return 'Modèle enregistré.';
  });
}

export async function saveEngineAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), modelId: f.id(), label: f.text(80), yearFrom: f.int(1950, 2100), yearTo: f.optInt(1950, 2100),
      fuel: z.enum(['petrol', 'diesel', 'hybrid', 'electric', 'lpg', 'other']).optional().transform((v) => v ?? null),
      displacementCc: f.optInt(0, 20_000), engineCode: f.optText(40), isActive: f.bool(),
    }), form);
    await saveEngine(actor, input);
    return 'Motorisation enregistrée.';
  });
}
