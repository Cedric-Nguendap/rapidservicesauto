'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { archiveAddress, archiveCustomerVehicle, getOrCreateCustomerForUser, saveAddress, saveCustomerVehicle, setMarketingPreferences } from '@/modules/customers';
import { redeemPoints } from '@/modules/engagement';
import { requireActionUser } from '@/modules/identity/session';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { addressSchema, vehicleSchema } from '@/app/_shared/schemas';

const myCustomerId = async () => (await getOrCreateCustomerForUser(await requireActionUser())).id;
const done = (message: string) => {
  revalidatePath('/compte', 'layout');
  return message;
};

export async function redeemPointsAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { points } = parseForm(z.object({ points: z.coerce.number({ error: 'Nombre de points attendu' }) }), form);
    const voucher = await redeemPoints(await myCustomerId(), points);
    return done(`Votre bon ${voucher.code} est prêt : utilisez-le dans votre panier.`);
  });
}

export async function saveMyAddressAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { id, ...input } = parseForm(addressSchema, form);
    await saveAddress(await myCustomerId(), id, input);
    return done('Adresse enregistrée.');
  });
}

export async function archiveMyAddressAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    await archiveAddress(await myCustomerId(), parseForm(z.object({ id: f.id() }), form).id);
    return done('Adresse supprimée.');
  });
}

export async function saveMyVehicleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { id, ...input } = parseForm(vehicleSchema, form);
    await saveCustomerVehicle(await myCustomerId(), id, input);
    return done('Véhicule enregistré.');
  });
}

export async function archiveMyVehicleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    await archiveCustomerVehicle(await myCustomerId(), parseForm(z.object({ id: f.id() }), form).id);
    return done('Véhicule retiré.');
  });
}

export async function saveMyPreferencesAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { whatsappShown, whatsapp, ...wanted } = parseForm(z.object({ email: f.bool(), sms: f.bool(), whatsapp: f.bool(), whatsappShown: f.bool() }), form);
    // Case absente de la page (canal non utilisé) : le choix déjà enregistré ne change pas.
    await setMarketingPreferences(await myCustomerId(), whatsappShown ? { ...wanted, whatsapp } : wanted, 'customer_account');
    return done('Préférences enregistrées.');
  });
}
