'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { safeReturnTo } from '@/modules/identity/session';
import { submitReview, toggleFavorite } from '@/modules/engagement';
import { subscribeBackInStock } from '@/modules/inventory';
import { submitRequest } from '@/modules/requests';
import { getProductPage } from '@/modules/storefront';
import { addToCart, setCartCoupon, updateCartLine } from '@/modules/sales';
import { describeVehicle } from '@/modules/vehicles';
import { AppError } from '@/platform/errors';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f, normalizePhone } from '@/platform/validation';
import { CART_COOKIE, cookieOptions, getCartOwner, getVehicle, VEHICLE_COOKIE } from './context';

/** Champ piège invisible : un robot le remplit, un humain non. */
const honeypot = { website: f.optText(200) };
const SENT = 'Merci, votre message a bien été envoyé.';

export async function contactAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({
      name: f.text(120), phone: f.optPhone(), email: f.optEmail(), subject: f.optText(160), message: f.text(4000), produit: f.optText(200), ...honeypot,
    }), form);
    if (input.website) return SENT;
    await enforceRateLimit(`request:${await clientIp()}`, 5, 3600);
    const product = input.produit ? await getProductPage(input.produit, null) : null;
    const number = await submitRequest({
      type: product ? 'product_question' : 'contact', name: input.name, phone: input.phone, email: input.email, customerId: (await getCartOwner()).customerId,
      subject: input.subject ?? (product ? `Question sur « ${product.name} »` : null), message: input.message, vehicle: (await getVehicle())?.label ?? null,
      reference: product?.variants[0]?.sku ?? null, productId: product?.id ?? null,
    });
    return `Message envoyé (demande ${number}). Nous vous répondons au plus vite.`;
  });
}

export async function partRequestAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({
      name: f.text(120), phone: f.phone(), email: f.optEmail(), vehicle: f.text(160), reference: f.optText(120), message: f.text(4000), ...honeypot,
    }), form);
    if (input.website) return SENT;
    await enforceRateLimit(`request:${await clientIp()}`, 5, 3600);
    const number = await submitRequest({
      type: 'part_search', name: input.name, phone: input.phone, email: input.email, customerId: (await getCartOwner()).customerId, subject: null,
      message: input.message, vehicle: input.vehicle, reference: input.reference, productId: null,
    }, form.getAll('photos'));
    return `Demande ${number} envoyée. Notre équipe recherche la pièce et vous recontacte.`;
  });
}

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
    await redirectWithToast(safeReturnTo(input.suite ?? undefined, '/boutique'), `Véhicule enregistré : les pièces compatibles sont signalées.`);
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

export async function toggleFavoriteAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ productId: f.id(), suite: f.optText(300) }), form);
    const { customerId } = await getCartOwner();
    if (!customerId) redirect(`/connexion?suite=${encodeURIComponent(safeReturnTo(input.suite ?? undefined, '/'))}`);
    const active = await toggleFavorite(customerId, input.productId);
    revalidatePath('/', 'layout');
    return { message: active ? 'Ajouté à vos favoris.' : 'Retiré de vos favoris.', data: { active } };
  });
}

/** Avis du client sur un produit reçu : publié après modération. */
export async function submitReviewAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ productId: f.id(), rating: z.coerce.number({ error: 'Choisissez une note' }), title: f.optText(200), body: f.text(4000), suite: f.optText(300) }), form);
    const { customerId } = await getCartOwner();
    if (!customerId) redirect(`/connexion?suite=${encodeURIComponent(safeReturnTo(input.suite ?? undefined, '/'))}`);
    await enforceRateLimit(`review:${customerId}`, 20, 3600);
    await submitReview(customerId, input.productId, { rating: input.rating, title: input.title, body: input.body });
    revalidatePath('/produits', 'layout');
    return 'Merci ! Votre avis sera publié après relecture par notre équipe.';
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
