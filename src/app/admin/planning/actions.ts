'use server';

import { z } from 'zod';
import { addClosure, deleteClosure, deleteResource, RESOURCE_TYPES, saveOpeningHours, saveResource, type OpeningRange } from '@/modules/garage';
import { AppError } from '@/platform/errors';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

/** Deux plages par jour au plus (matin et après-midi) : champs `open-<jour>-<n>` et `close-<jour>-<n>`. */
export async function saveHoursAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const hours: OpeningRange[] = [];
    for (let weekday = 1; weekday <= 7; weekday++) {
      for (const n of [1, 2]) {
        const opensAt = String(form.get(`open-${weekday}-${n}`) ?? '').trim();
        const closesAt = String(form.get(`close-${weekday}-${n}`) ?? '').trim();
        if (!opensAt && !closesAt) continue;
        if (!opensAt || !closesAt) throw new AppError('VALIDATION_FAILED', 'Chaque plage doit avoir une heure d’ouverture et une heure de fermeture.');
        hours.push({ weekday, opensAt, closesAt });
      }
    }
    await saveOpeningHours(actor, hours);
    return 'Horaires enregistrés.';
  });
}

export async function addClosureAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await addClosure(actor, parseForm(z.object({ startsAt: f.dateTime(), endsAt: f.dateTime(), reason: f.text(200) }), form));
    return 'Fermeture ajoutée.';
  });
}

export async function deleteClosureAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await deleteClosure(actor, parseForm(z.object({ id: f.id() }), form).id);
    return 'Fermeture supprimée.';
  });
}

export async function saveResourceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await saveResource(actor, parseForm(z.object({
      id: f.optId(), name: f.text(80), type: z.enum(Object.keys(RESOURCE_TYPES) as [keyof typeof RESOURCE_TYPES]),
      isActive: f.bool(), position: f.optInt(0, 1000).transform((v) => v ?? 0),
    }), form));
    return 'Poste enregistré.';
  });
}

export async function deleteResourceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteResource(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/planning', message);
  });
}
