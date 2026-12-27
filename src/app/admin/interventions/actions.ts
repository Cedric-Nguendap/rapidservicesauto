'use server';

import { z } from 'zod';
import { collectInvoicePayment, remindInvoiceNow, updateInvoiceFollowup } from '@/modules/billing';
import { searchVariants } from '@/modules/catalog';
import { changeAppointmentStatus, getAppointment } from '@/modules/garage';
import { getActor } from '@/modules/identity/session';
import {
  addInterventionNote, addInterventionPhotos, addPart, addTask, cancelPart, consumePart, reservePart, returnPart, assignMechanic, changePhase, openIntervention, saveInterventionDetails, setInterventionPurchaseOrder, setTaskStatus,
  formatMinutes, getIntervention, interventionUrl, invoiceIntervention, startTimer, stopTimer, unassignMechanic, type Phase,
} from '@/modules/interventions';
import { COUNTER_METHOD_LABELS, type CounterMethod } from '@/modules/payments';
import { requestInvoiceMobileMoney } from '@/modules/sales';
import { AppError } from '@/platform/errors';
import { fcfa } from '@/ui/display';
import { can } from '@/platform/rbac';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const idSchema = z.object({ id: f.id() });
/** Date « jour » facultative (champ `date`) : AAAA-MM-JJ ou vide. */
const optDay = () => z.string().optional().transform((v) => v || null).pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide').nullable());
const counterMethod = () => z.enum(Object.keys(COUNTER_METHOD_LABELS) as [CounterMethod, ...CounterMethod[]], { error: 'Choisissez le moyen de paiement' });
const PHASE_VALUES = ['intake', 'diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'done', 'ready', 'released', 'cancelled'] as const;

export async function openInterventionAction(_: ActionState, form: FormData): Promise<ActionState> {
  let target = '';
  const result = await staffAction(async (actor) => {
    const input = parseForm(z.object({
      customerId: f.optId(), contactName: f.optText(120), contactPhone: f.optPhone(), contactEmail: f.optEmail(), customerVehicleId: f.optId(),
      vehicleText: f.optText(160), appointmentId: f.optId(), quoteId: f.optId(), reportedProblem: f.optText(2000), mileageIn: f.optInt(0, 3_000_000),
      estimatedCompletionAt: f.optDateTime(), purchaseOrderNumber: f.optText(60),
    }), form);
    const opened = await openIntervention(actor, input);
    // Le rendez-vous confirmé passe « véhicule arrivé » : le planning reflète la réception.
    if (input.appointmentId && can(actor, 'garage.manage')) {
      const appointment = await getAppointment(actor, input.appointmentId);
      if (appointment?.status === 'confirmed') await changeAppointmentStatus(actor, input.appointmentId, 'checked_in', null);
    }
    target = `/admin/interventions/${opened.id}`;
    return `Intervention ${opened.number} ouverte.`;
  });
  if (target) await redirectWithToast(target, result.message);
  return result;
}

export async function changePhaseAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ to: z.enum(PHASE_VALUES), note: f.optText(500) }), form);
    await changePhase(actor, input.id, input.to as Phase, input.note);
    return 'Étape enregistrée.';
  });
}

export async function saveDetailsAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({
      diagnosis: f.optText(4000), workToDo: f.optText(4000), observations: f.optText(4000), mileageIn: f.optInt(0, 3_000_000),
      estimatedCompletionAt: f.optDateTime(), internalNotes: f.optText(4000),
    }), form);
    await saveInterventionDetails(actor, input.id, input);
    return 'Fiche enregistrée.';
  });
}

export async function assignAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ userId: f.id(), role: z.enum(['lead', 'assistant']) }), form);
    await assignMechanic(actor, input.id, input.userId, input.role);
    return 'Mécanicien affecté.';
  });
}

export async function unassignAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ userId: f.id() }), form);
    await unassignMechanic(actor, input.id, input.userId);
    return 'Affectation retirée.';
  });
}

export async function addTaskAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ description: f.text(300) }), form);
    await addTask(actor, input.id, input.description);
    return 'Tâche ajoutée.';
  });
}

export async function taskStatusAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ taskId: f.id(), status: z.enum(['todo', 'in_progress', 'done', 'cancelled']) }), form);
    await setTaskStatus(actor, input.taskId, input.status);
  });
}

export async function timerAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ timer: z.enum(['start', 'stop']) }), form);
    if (input.timer === 'start') {
      await startTimer(actor, input.id);
      return 'Chronomètre démarré.';
    }
    return `Temps enregistré : ${formatMinutes(await stopTimer(actor, input.id))}.`;
  });
}

export async function addNoteAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ body: f.text(2000), visibility: z.enum(['internal', 'customer']) }), form);
    await addInterventionNote(actor, input.id, input.body, input.visibility);
    return input.visibility === 'customer' ? 'Message visible par le client ajouté.' : 'Note interne ajoutée.';
  });
}

export async function addPhotosAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ phase: z.enum(['before', 'during', 'after', 'diagnosis']), visibleToCustomer: f.bool() }), form);
    const n = await addInterventionPhotos(actor, input.id, form.getAll('photos'), input.phase, input.visibleToCustomer);
    return `${n} photo${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}.`;
  });
}

/* ---------- Pièces ---------- */

export async function searchVariantsForWorkshop(q: string) {
  const actor = await getActor();
  return searchVariants(actor, String(q).slice(0, 100), 8);
}

export async function addPartAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({
      variantId: f.optId(), quantity: f.int(1, 999), description: f.optText(300), unitPrice: f.optAmount(),
    }), form);
    const status = await addPart(actor, input.id, input);
    return status === 'reserved' ? 'Pièce ajoutée et réservée en stock.' : 'Pièce ajoutée : à commander ou à réserver.';
  });
}

const PART_MESSAGES = { reserve: 'Pièce réservée.', consume: 'Pièce posée : sortie de stock enregistrée.', return: 'Pièce rendue au stock.', cancel: 'Pièce retirée.' } as const;

export async function partAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { partId, op } = parseForm(z.object({ partId: f.id(), op: z.enum(['reserve', 'consume', 'return', 'cancel']) }), form);
    if (op === 'reserve') await reservePart(actor, partId);
    if (op === 'consume') await consumePart(actor, partId);
    if (op === 'return') await returnPart(actor, partId, null);
    if (op === 'cancel') await cancelPart(actor, partId);
    return PART_MESSAGES[op];
  });
}

const extraSchema = z.array(z.object({
  lineType: z.enum(['labor', 'fee', 'discount']), description: z.string().trim().min(1, 'Désignation obligatoire').max(200),
  quantity: f.decimal(), unitPrice: z.string().regex(/^\d{1,9}$/, 'Prix invalide').transform((v) => BigInt(v)),
})).max(30);

export async function invoiceInterventionAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, extras } = parseForm(idSchema.extend({ extras: f.text(20_000) }), form);
    let parsed: unknown;
    try {
      parsed = JSON.parse(extras);
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Lignes ajoutées illisibles.');
    }
    const lines = extraSchema.safeParse(parsed);
    if (!lines.success) throw new AppError('VALIDATION_FAILED', `Ligne ajoutée : ${lines.error.issues[0]?.message ?? 'saisie invalide'}.`);
    const invoice = await invoiceIntervention(actor, id, lines.data);
    return `Facture ${invoice.number} émise et envoyée au client.`;
  });
}

/** Numéro du bon de commande du client (professionnels), modifiable jusqu'à la facture. */
export async function interventionPurchaseOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ purchaseOrderNumber: f.optText(60) }), form);
    await setInterventionPurchaseOrder(actor, input.id, input.purchaseOrderNumber);
    return input.purchaseOrderNumber ? 'Bon de commande enregistré.' : 'Bon de commande retiré.';
  });
}

/** Demande de paiement Mobile Money de la facture de l'intervention, envoyée au téléphone du client (solde ou acompte). */
export async function requestInterventionMobileMoneyAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ interventionId: f.id(), phone: f.text(30), operator: f.text(40), amount: f.optAmount() }), form);
    const i = await getIntervention(actor, input.interventionId);
    if (!i?.invoice) throw new AppError('PRECONDITION_FAILED', 'Émettez d’abord la facture de l’intervention.');
    const result = await requestInvoiceMobileMoney(actor, i.invoice.id, { phone: input.phone, operator: input.operator, amount: input.amount ?? null, url: interventionUrl(i) });
    if (result.state === 'failed') throw new AppError('PRECONDITION_FAILED', `Demande refusée par l’opérateur : ${result.message}`);
    return 'Demande envoyée : le client valide le paiement sur son téléphone. Le reçu sera émis à la confirmation.';
  });
}

export async function collectInvoiceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ invoiceId: f.id(), method: counterMethod(), amount: f.optAmount() }), form);
    const { amount, due } = await collectInvoicePayment(actor, input.invoiceId, input.method, input.amount);
    return due > 0n ? `Paiement partiel de ${fcfa(amount)} encaissé : reçu émis, reste ${fcfa(due)}.` : `Paiement de ${fcfa(amount)} encaissé : reçu émis.`;
  });
}

/** Restitution d'un véhicule dont la facture n'est pas soldée : encaissement éventuel, motif et échéance. */
export async function releaseAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ note: f.optText(500), dueDate: optDay(), collectAmount: f.optAmount(), method: counterMethod().optional() }), form);
    const payment = input.collectAmount ? { amount: input.collectAmount, method: input.method ?? 'cash_counter' } : null;
    await changePhase(actor, input.id, 'released', input.note, undefined, { dueDate: input.dueDate, payment });
    return 'Véhicule restitué.';
  });
}

export async function invoiceFollowupAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ invoiceId: f.id(), dueDate: optDay(), note: f.optText(500) }), form);
    await updateInvoiceFollowup(actor, input.invoiceId, input);
    return 'Échéance enregistrée.';
  });
}

export async function remindInvoiceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { invoiceId } = parseForm(z.object({ invoiceId: f.id() }), form);
    await remindInvoiceNow(actor, invoiceId);
    return 'Relance envoyée au client.';
  });
}
