'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { bookAppointment, cancelMyAppointment, getPublicService, respondToProposal } from '@/modules/garage';
import { getSessionUser } from '@/modules/identity/session';
import { decideQuoteOnline } from '@/modules/quotes';
import { submitRequest } from '@/modules/requests';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f } from '@/platform/validation';

const bookingSchema = z.object({
  serviceIds: z.array(z.uuid()).min(1, 'Choisissez au moins une prestation').max(5),
  startsAt: z.iso.datetime({ offset: true, error: 'Choisissez un créneau' }).transform((v) => new Date(v)),
  contactName: f.text(120),
  contactPhone: f.phone(),
  contactEmail: f.optEmail(),
  customerVehicleId: f.optId(),
  vehicleText: f.optText(160),
  problemDescription: f.optText(2000),
});

export async function bookAppointmentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(bookingSchema, form);
    await enforceRateLimit(`booking:${await clientIp()}`, 10, 3600);
    const user = await getSessionUser();
    const customerId = user ? (await getOrCreateCustomerForUser(user)).id : null;
    const result = await bookAppointment({ customerId, userId: user?.id ?? null }, {
      ...input, customerVehicleId: customerId ? input.customerVehicleId : null,
    });
    redirect(`/rendez-vous/${result.number}?t=${result.token}&nouveau=1`);
  });
}

const accessSchema = z.object({ number: f.text(40), t: f.optText(80) });

async function access(form: FormData) {
  const { number, t } = parseForm(accessSchema, form);
  await enforceRateLimit(`appointment:${await clientIp()}`, 30, 3600);
  const user = await getSessionUser();
  return { number, access: { customerId: user ? (await getOrCreateCustomerForUser(user)).id : null, token: t } };
}

export async function respondToProposalAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { number, access: a } = await access(form);
    const accept = form.get('decision') === 'accept';
    await respondToProposal(number, a, accept);
    revalidatePath(`/rendez-vous/${number}`);
    return accept ? 'Rendez-vous confirmé.' : 'Proposition refusée : la demande est annulée.';
  });
}

export async function cancelMyAppointmentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { number, access: a } = await access(form);
    await cancelMyAppointment(number, a);
    revalidatePath(`/rendez-vous/${number}`);
    return 'Rendez-vous annulé.';
  });
}

/* ---------- Devis atelier ---------- */

export async function workshopQuoteRequestAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({
      name: f.text(120), phone: f.phone(), email: f.optEmail(), vehicle: f.text(160), prestation: f.optText(120), message: f.text(4000), website: f.optText(200),
    }), form);
    if (input.website) return 'Merci, votre demande a bien été envoyée.';
    await enforceRateLimit(`request:${await clientIp()}`, 5, 3600);
    const user = await getSessionUser();
    const service = input.prestation ? await getPublicService(input.prestation) : null;
    const number = await submitRequest({
      type: 'workshop_quote', name: input.name, phone: input.phone, email: input.email, customerId: user ? (await getOrCreateCustomerForUser(user)).id : null,
      subject: service ? `Devis : ${service.name}` : 'Demande de devis atelier', message: input.message, vehicle: input.vehicle, reference: null, productId: null,
    }, form.getAll('photos'));
    return `Demande ${number} envoyée. Le garage étudie votre besoin et vous adresse un devis.`;
  });
}

export async function decideQuoteAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { number, t, decision, comment } = parseForm(z.object({
      number: f.text(40), t: f.optText(80), decision: z.enum(['accepted', 'rejected']), comment: f.optText(1000),
    }), form);
    await enforceRateLimit(`quote:${await clientIp()}`, 30, 3600);
    const user = await getSessionUser();
    const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
    await decideQuoteOnline(number, { customerId, token: t }, decision, comment, await clientIp());
    revalidatePath(`/devis/${number}`);
    return decision === 'accepted' ? 'Devis accepté : le garage vous contacte pour planifier les travaux.' : 'Devis refusé. Merci de votre réponse.';
  });
}
