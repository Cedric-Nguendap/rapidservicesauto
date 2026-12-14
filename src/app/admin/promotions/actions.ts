'use server';

import { z } from 'zod';
import { deleteCoupon, deletePromotion, findProductIdsBySkus, saveCoupon, savePromotion } from '@/modules/pricing';
import { AppError } from '@/platform/errors';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

/** « 15 » ou « 12,5 » % → points de base ; montant → FCFA. */
const discountValue = (type: string, raw: string | null): number => {
  if (type === 'free_shipping') return 0;
  const text = (raw ?? '').replace(/\s/g, '').replace(',', '.');
  const n = Number(text);
  if (!text || !Number.isFinite(n) || n <= 0) throw new AppError('VALIDATION_FAILED', 'Indiquez la remise.', { fieldErrors: { value: 'Remise invalide' } });
  return type === 'percentage' ? Math.round(n * 100) : Math.round(n);
};

export async function savePromotionAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), name: f.text(120), type: z.enum(['percentage', 'fixed_amount']), value: f.optText(20), scope: z.enum(['all', 'category', 'brand', 'product']),
      categories: z.array(f.id()).default([]), brands: z.array(f.id()).default([]), skus: f.optText(5000),
      startsAt: f.dateTime(), endsAt: f.optDateTime(), isActive: f.bool(),
    }), form);
    let targetIds: string[] = [];
    if (input.scope === 'category') targetIds = input.categories;
    if (input.scope === 'brand') targetIds = input.brands;
    if (input.scope === 'product') {
      const { ids, missing } = await findProductIdsBySkus((input.skus ?? '').split(/[\s,;]+/));
      if (missing.length) throw new AppError('VALIDATION_FAILED', `SKU introuvable : ${missing.join(', ')}`, { fieldErrors: { skus: 'SKU introuvable' } });
      targetIds = ids;
    }
    await savePromotion(actor, { ...input, value: discountValue(input.type, input.value), targetIds });
    return 'Promotion enregistrée.';
  });
}

export async function saveCouponAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), code: f.text(30), label: f.text(120), type: z.enum(['percentage', 'fixed_amount', 'free_shipping']), value: f.optText(20),
      minOrderAmount: f.optAmount(), maxDiscountAmount: f.optAmount(), usageLimitTotal: f.optInt(1, 1_000_000), usageLimitPerCustomer: f.optInt(1, 1000),
      startsAt: f.dateTime(), endsAt: f.optDateTime(), isActive: f.bool(),
    }), form);
    await saveCoupon(actor, { ...input, value: discountValue(input.type, input.value) });
    return 'Code promo enregistré.';
  });
}

export async function deletePromotionAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deletePromotion(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/promotions', message);
  });
}

export async function deleteCouponAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteCoupon(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/promotions/codes', message);
  });
}
