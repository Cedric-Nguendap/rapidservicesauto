'use server';

import { z } from 'zod';
import { deleteBrand, deleteCategory, saveBrand, saveCategory } from '@/modules/catalog';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function saveCategoryAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), parentId: f.optId(), name: f.text(80), icon: f.optText(40), description: f.optText(500), position: f.int(0, 1000).default(0), isActive: f.bool(),
    }), form);
    await saveCategory(actor, input);
    return 'Catégorie enregistrée.';
  });
}

export async function saveBrandAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await saveBrand(actor, parseForm(z.object({ id: f.optId(), name: f.text(80), isActive: f.bool() }), form));
    return 'Marque enregistrée.';
  });
}

export async function deleteCategoryAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteCategory(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/categories', message);
  });
}

export async function deleteBrandAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteBrand(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/categories', message);
  });
}
