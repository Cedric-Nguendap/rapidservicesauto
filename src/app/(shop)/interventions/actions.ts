'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getSessionUser } from '@/modules/identity/session';
import { getInterventionForCustomer, interventionUrl } from '@/modules/interventions';
import { activePaymentForInvoice } from '@/modules/payments';
import { checkPayment, startInvoicePayment } from '@/modules/sales';
import { AppError } from '@/platform/errors';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f } from '@/platform/validation';
import type { PaymentPollState } from '../_payment/waiting';

/** Suivi d'intervention vu par le client : compte propriétaire ou lien signé. */
async function findForCustomer(number: string, token: string | null) {
  const user = await getSessionUser();
  const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
  return getInterventionForCustomer(number, { customerId, token });
}

/** Le client règle sa facture d'atelier par Mobile Money ; le montant est toujours le solde calculé côté serveur. */
export async function startInterventionPaymentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ number: f.text(30), token: f.optText(100), phone: f.text(30), operator: f.text(40) }), form);
    await enforceRateLimit(`pay:${await clientIp()}`, 15, 3600);
    const i = await findForCustomer(input.number, input.token);
    if (!i?.invoice) throw new AppError('NOT_FOUND', 'Facture introuvable.');
    if (i.invoice.due <= 0n) throw new AppError('PRECONDITION_FAILED', 'Cette facture est déjà réglée.');
    const result = await startInvoicePayment(i.invoice.id, { phone: input.phone, operator: input.operator, url: interventionUrl(i) });
    revalidatePath('/interventions', 'layout');
    if (result.state === 'failed') throw new AppError('PRECONDITION_FAILED', `Paiement refusé : ${result.message}`);
    return 'Demande envoyée : validez le paiement sur votre téléphone.';
  });
}

/** Interrogé par la page d'attente : revérifie le paiement s'il est dû, puis renvoie l'état de la facture. */
export async function pollInterventionPaymentAction(number: string, token: string | null): Promise<PaymentPollState> {
  await enforceRateLimit(`poll:${await clientIp()}`, 240, 3600);
  const i = await findForCustomer(number, token);
  if (!i?.invoice) return 'other';
  const active = await activePaymentForInvoice(i.invoice.id);
  if (active && (!active.nextCheckAt || active.nextCheckAt <= new Date())) await checkPayment(active.id, 'customer').catch(() => undefined);
  const fresh = await findForCustomer(number, token);
  if (!fresh?.invoice) return 'other';
  if (fresh.invoice.due <= 0n) return 'paid';
  return (await activePaymentForInvoice(fresh.invoice.id)) ? 'pending' : 'unpaid';
}
