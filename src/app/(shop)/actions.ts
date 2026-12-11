'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { safeReturnTo } from '@/modules/identity/session';
import { subscribeBackInStock } from '@/modules/inventory';
import { addToCart, setCartCoupon, updateCartLine } from '@/modules/sales';
import { describeVehicle } from '@/modules/vehicles';
import { AppError } from '@/platform/errors';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f, normalizePhone } from '@/platform/validation';
import { CART_COOKIE, cookieOptions, getCartOwner, VEHICLE_COOKIE } from './context';

export async function addToCartAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ variantId: f.id(), quantity: f.optInt(1, 99), direct: f.bool() }), form);
    await enforceRateLimit(`cart:${await clientIp()}`, 120, 600);
    const { token, count } = await addToCart(await getCartOwner(), input.variantId, input.quantity ?? 1);
    if (token) (await cookies()).set(CART_COOKIE, token, cookieOptions(60));
    revalidatePath('/', 'layout');
    if (input.direct) redirect('/panier');
    return { message: 'Article ajouté au panier.', data: { count } };
  });
}

export async function updateCartLineAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ variantId: f.id(), quantity: f.int(0, 99) }), form);
    await updateCartLine(await getCartOwner(), input.variantId, input.quantity);
    revalidatePath('/', 'layout');
    return input.quantity === 0 ? 'Article retiré du panier.' : undefined;
  });
}

export async function couponAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ code: f.optText(40), remove: f.bool() }), form);
    if (!input.remove && !input.code) throw new AppError('VALIDATION_FAILED', 'Saisissez un code promo.', { fieldErrors: { code: 'Saisissez un code promo' } });
    await enforceRateLimit(`coupon:${await clientIp()}`, 20, 600);
    const coupon = await setCartCoupon(await getCartOwner(), input.remove ? null : input.code);
    revalidatePath('/panier');
    return coupon ? `Code ${coupon.code} appliqué.` : 'Code promo retiré.';
  });
}

export async function setVehicleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ makeId: f.id(), modelId: f.id(), year: f.optInt(1950, 2100), engineId: f.optId(), suite: f.optText(300) }), form);
    const vehicle = await describeVehicle({ makeId: input.makeId, modelId: input.modelId, year: input.year, engineId: input.engineId });
    if (!vehicle) throw new AppError('VALIDATION_FAILED', 'Ce véhicule est introuvable. Reprenez la sélection.');
    const value = { makeId: vehicle.makeId, modelId: vehicle.modelId, year: vehicle.year, engineId: vehicle.engineId };
    (await cookies()).set(VEHICLE_COOKIE, JSON.stringify(value), cookieOptions(365));
    revalidatePath('/', 'layout');
    redirect(safeReturnTo(input.suite ?? undefined, '/boutique'));
  });
}

export async function clearVehicleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    (await cookies()).delete(VEHICLE_COOKIE);
    revalidatePath('/', 'layout');
    const suite = form.get('suite');
    redirect(safeReturnTo(typeof suite === 'string' ? suite : undefined, '/vehicule'));
  });
}

export async function backInStockAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ variantId: f.id(), contact: f.text(200) }), form);
    await enforceRateLimit(`alert:${await clientIp()}`, 10, 3600);
    const isEmail = input.contact.includes('@');
    const email = isEmail ? z.email().safeParse(input.contact.toLowerCase()).data ?? null : null;
    const phone = isEmail ? null : normalizePhone(input.contact);
    if (!email && !phone) throw new AppError('VALIDATION_FAILED', 'Indiquez un numéro de téléphone ou un e-mail valide.', { fieldErrors: { contact: 'Téléphone ou e-mail invalide' } });
    await subscribeBackInStock({ variantId: input.variantId, email, phone, customerId: (await getCartOwner()).customerId });
    return 'C’est noté : vous serez prévenu dès le retour en stock.';
  });
}
