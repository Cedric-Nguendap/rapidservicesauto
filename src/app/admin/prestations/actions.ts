'use server';

import { z } from 'zod';
import { deleteService, PRICING_TYPES, RESOURCE_TYPES, saveService } from '@/modules/garage';
import { storeImage } from '@/modules/media';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

export async function saveServiceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), name: f.text(120), slug: f.optText(120), shortDescription: f.optText(300), description: f.optText(5000),
      pricingType: z.enum(keys(PRICING_TYPES)), price: f.optAmount(), durationMinutes: f.optInt(5, 24 * 60), conditions: f.optText(1000),
      bookableOnline: f.bool(), requiredResourceType: z.enum(keys(RESOURCE_TYPES)).or(z.literal('')).optional().transform((v) => v || null),
      isActive: f.bool(), position: f.optInt(0, 1000).transform((v) => v ?? 0), removeImage: f.bool(),
    }), form);
    const image = form.get('image');
    const imageMediaId = image instanceof File && image.size > 0
      ? (await storeImage(image, 'prestations', actor.userId)).id
      : input.removeImage ? null : undefined;
    await saveService(actor, { ...input, imageMediaId });
    return 'Prestation enregistrée.';
  });
}

export async function deleteServiceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteService(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/prestations', message);
  });
}
