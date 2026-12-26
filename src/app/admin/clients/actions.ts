'use server';

import { z } from 'zod';
import { addressSchema, vehicleSchema } from '@/app/_shared/schemas';
import {
  archiveAddressForCustomer, archiveVehicleForCustomer, deleteCustomer, saveAddressForCustomer, saveCustomer, saveVehicleForCustomer,
} from '@/modules/customers';
import { adjustPoints } from '@/modules/engagement';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function saveCustomerAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), type: z.enum(['individual', 'business']), name: f.optText(120), companyName: f.optText(160), taxId: f.optText(60), tradeRegister: f.optText(60),
      email: f.optEmail(), phone: f.optPhone(), internalNotes: f.optText(2000), source: z.enum(['web', 'counter', 'phone', 'import']).default('counter'),
    }), form);
    const id = await saveCustomer(actor, input);
    if (!input.id) await redirectWithToast(`/admin/clients/${id}`, 'Fiche client créée.');
    return 'Fiche client enregistrée.';
  });
}

const addressWithCustomer = addressSchema.extend({ customerId: f.id() });
const vehicleWithCustomer = vehicleSchema.extend({ customerId: f.id() });

export async function saveCustomerAddressAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { customerId, id, ...input } = parseForm(addressWithCustomer, form);
    await saveAddressForCustomer(actor, customerId, id, input);
    return 'Adresse enregistrée.';
  });
}

export async function archiveCustomerAddressAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ customerId: f.id(), id: f.id() }), form);
    await archiveAddressForCustomer(actor, input.customerId, input.id);
    return 'Adresse supprimée.';
  });
}

export async function saveCustomerVehicleAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { customerId, id, ...input } = parseForm(vehicleWithCustomer, form);
    await saveVehicleForCustomer(actor, customerId, id, input);
    return 'Véhicule enregistré.';
  });
}

export async function archiveCustomerVehicleAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ customerId: f.id(), id: f.id() }), form);
    await archiveVehicleForCustomer(actor, input.customerId, input.id);
    return 'Véhicule retiré.';
  });
}

export async function adjustLoyaltyAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { customerId, points, reason } = parseForm(z.object({ customerId: f.id(), points: z.coerce.number({ error: 'Nombre de points attendu' }), reason: f.text(300) }), form);
    await adjustPoints(actor, customerId, points, reason);
    return 'Solde de points mis à jour.';
  });
}
/** Supprime un client sans historique ; sinon l'anonymise (droit à l'effacement) en gardant commandes et factures. */
export async function deleteCustomerAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteCustomer(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/clients', message);
  });
}
