'use server';

import { z } from 'zod';
import { searchVariants } from '@/modules/catalog';
import { getAppointment } from '@/modules/garage';
import { getActor } from '@/modules/identity/session';
import { linkQuote } from '@/modules/interventions';
import {
  cancelQuote, createQuote, recordQuoteDecision, reviseQuote, saveQuoteDraft, sendQuote, type QuoteLineInput,
} from '@/modules/quotes';
import { can } from '@/platform/rbac';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const day = () => z.string({ error: 'Date obligatoire' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide');

const lineSchema = z.object({
  lineType: z.enum(['labor', 'part', 'fee', 'discount']),
  description: z.string().max(300),
  quantity: z.string().max(12),
  unitPrice: z.string().regex(/^\d{1,12}$/, 'Prix invalide').transform((v) => BigInt(v)),
  serviceId: z.uuid().nullable(),
  variantId: z.uuid().nullable(),
});

const linesField = () => z.string().transform((raw, ctx): QuoteLineInput[] => {
  let json: unknown;
  try {
    json = JSON.parse(raw || '[]');
  } catch {
    json = null;
  }
  const parsed = z.array(lineSchema).max(100).safeParse(json);
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', message: 'Lignes du devis illisibles : vérifiez les prix (nombres entiers en FCFA).' });
    return z.NEVER;
  }
  return parsed.data;
});

export async function createQuoteAction(_: ActionState, form: FormData): Promise<ActionState> {
  let target = '';
  const result = await staffAction(async (actor) => {
    const input = parseForm(z.object({
      customerId: f.optId(), contactName: f.optText(120), contactPhone: f.optPhone(), contactEmail: f.optEmail(),
      customerVehicleId: f.optId(), vehicleText: f.optText(160), kind: z.enum(['workshop', 'parts_only']),
      requestId: f.optId(), appointmentId: f.optId(), interventionId: f.optId(), validUntil: day(),
    }), form);
    // Depuis un rendez-vous : les prestations réservées deviennent les premières lignes de main-d'œuvre.
    const appointment = input.appointmentId && can(actor, 'garage.read') ? await getAppointment(actor, input.appointmentId) : null;
    const lines: QuoteLineInput[] = (appointment?.services ?? []).map((s) => ({
      lineType: 'labor', description: s.name, quantity: '1', unitPrice: s.price ?? 0n, serviceId: s.id, variantId: null,
    }));
    const quote = await createQuote(actor, { ...input, lines });
    // Devis établi depuis l'atelier : l'intervention attend désormais l'accord du client.
    if (input.interventionId) await linkQuote(actor, input.interventionId, quote.id);
    target = `/admin/devis/${quote.id}`;
    return `Devis ${quote.number} ouvert.`;
  });
  if (target) await redirectWithToast(target, result.message);
  return result;
}

export async function saveQuoteDraftAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.id(), lines: linesField(), validUntil: day(), notesToCustomer: f.optText(2000), intent: z.enum(['save', 'send']).default('save'),
    }), form);
    await saveQuoteDraft(actor, input.id, input);
    if (input.intent === 'send') {
      await sendQuote(actor, input.id);
      return 'Devis envoyé : le client a reçu son lien.';
    }
    return 'Brouillon enregistré.';
  });
}

export async function reviseQuoteAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await reviseQuote(actor, parseForm(z.object({ id: f.id() }), form).id);
    return 'Nouvelle version en brouillon.';
  });
}

export async function recordQuoteDecisionAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.id(), decision: z.enum(['accepted', 'rejected']), channel: z.enum(['counter', 'phone']), comment: f.optText(1000),
    }), form);
    await recordQuoteDecision(actor, input.id, input.decision, input.channel, input.comment);
    return input.decision === 'accepted' ? 'Accord du client enregistré.' : 'Refus du client enregistré.';
  });
}

export async function cancelQuoteAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), reason: f.text(300) }), form);
    await cancelQuote(actor, input.id, input.reason);
    return 'Devis annulé.';
  });
}

/** Recherche d'articles du catalogue pour une ligne « pièce ». */
export async function searchVariantsForQuote(q: string) {
  const actor = await getActor();
  return searchVariants(actor, String(q).slice(0, 100), 8);
}
