import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getSessionUser, requireUser } from '@/modules/identity/session';
import { mergeGuestCart, type CartOwner } from '@/modules/sales';
import { describeVehicle, listEngines, listMakes, listModels, listYears, type DescribedVehicle } from '@/modules/vehicles';
import { getEnv } from '@/platform/config/env';
import { getSetting } from '@/platform/settings';

export const VEHICLE_COOKIE = 'rsa_vehicle';
export const CART_COOKIE = 'rsa_cart';

const selectionSchema = z.object({ makeId: z.uuid(), modelId: z.uuid(), year: z.number().int().nullable(), engineId: z.uuid().nullable() });

export const cookieOptions = (days: number) => ({
  httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: days * 86_400, secure: getEnv().APP_URL.startsWith('https:'),
});

/** Véhicule choisi par le visiteur (cookie), revérifié contre le référentiel. */
export const getVehicle = cache(async (): Promise<DescribedVehicle | null> => {
  const raw = (await cookies()).get(VEHICLE_COOKIE)?.value;
  if (!raw) return null;
  try {
    const parsed = selectionSchema.safeParse(JSON.parse(raw));
    return parsed.success ? await describeVehicle(parsed.data) : null;
  } catch {
    return null;
  }
});

/**
 * Panier courant. Un client connecté utilise le panier de son compte ; si un panier visiteur
 * existe encore dans son navigateur, ses articles y sont d'abord fusionnés (opération idempotente).
 */
export const getCartOwner = cache(async (): Promise<CartOwner> => {
  const token = (await cookies()).get(CART_COOKIE)?.value?.slice(0, 200) ?? null;
  const user = await getSessionUser();
  if (!user) return { customerId: null, token };
  const customer = await getOrCreateCustomerForUser(user);
  if (token) await mergeGuestCart(token, customer.id);
  return { customerId: customer.id, token: null };
});

/** Espace client : compte connecté et sa fiche client. */
export async function requireCustomer(returnTo: string) {
  const user = await requireUser(returnTo);
  const customer = await getOrCreateCustomerForUser(user);
  return { user, customer };
}

export interface Option { value: string; label: string }
export interface SelectorData { makeId: string; modelId: string; year: number | null; engineId: string | null; models: Option[]; years: number[]; engines: Option[] }

export async function getSelectorData(vehicle: DescribedVehicle | null): Promise<{ makes: Option[]; initial: SelectorData | null }> {
  const makes = (await listMakes()).map((m) => ({ value: m.id, label: m.name }));
  if (!vehicle) return { makes, initial: null };
  const [models, years, engines] = await Promise.all([
    listModels(vehicle.makeId), listYears(vehicle.modelId), vehicle.year ? listEngines(vehicle.modelId, vehicle.year) : Promise.resolve([]),
  ]);
  return {
    makes,
    initial: {
      makeId: vehicle.makeId, modelId: vehicle.modelId, year: vehicle.year, engineId: vehicle.engineId,
      models: models.map((m) => ({ value: m.id, label: m.name })), years, engines: engines.map((e) => ({ value: e.id, label: e.name })),
    },
  };
}

/** Coordonnées et options de vente publiques. Une information non renseignée n'est jamais inventée : elle est masquée. */
export const getShopInfo = cache(async () => {
  const [address, hours, phone, email, whatsapp, payment, pickup, delivery, returnsDays] = await Promise.all([
    getSetting('contact.address'), getSetting('contact.hours'), getSetting('contact.phone'), getSetting('contact.email'),
    getSetting('contact.whatsapp_number'), getSetting('payment.methods'), getSetting('fulfillment.pickup_enabled'),
    getSetting('fulfillment.delivery_enabled'), getSetting('returns.window_days'),
  ]);
  const paymentLabels = payment
    ? [payment.mobileMoneyOnline && 'Mobile Money en ligne', payment.cashAtCounter && 'à la caisse', payment.cashOnDelivery && 'à la livraison'].filter((v): v is string => !!v)
    : [];
  return { address, hours, phone, email, whatsapp, payment, paymentLabels, pickup, delivery, returnsDays, demo: getEnv().APP_ENV !== 'production' };
});
export type ShopInfo = Awaited<ReturnType<typeof getShopInfo>>;

export const whatsappHref = (number: string, text: string) => `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
