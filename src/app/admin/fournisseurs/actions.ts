'use server';

import { z } from 'zod';
import { searchVariants } from '@/modules/catalog';
import { getActor } from '@/modules/identity/session';
import {
  cancelPurchaseOrder, closePurchaseOrder, createPurchaseOrder, deletePurchaseOrderDraft, deleteSupplier, draftFromSuggestions, receivePurchaseOrder, savePurchaseOrderDraft, saveSupplier, sendPurchaseOrder,
  setPreferredSupplier,
} from '@/modules/purchasing';
import { AppError } from '@/platform/errors';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const idSchema = z.object({ id: f.id() });

/** Exécute l'action puis, si elle a réussi, ouvre la page indiquée. */
async function andOpen(fn: (actor: Awaited<ReturnType<typeof getActor>>) => Promise<{ message: string; href: string }>): Promise<ActionState> {
  let target = '';
  const result = await staffAction(async (actor) => {
    const { message, href } = await fn(actor);
    target = href;
    return message;
  });
  if (target) await redirectWithToast(target, result.message);
  return result;
}

export async function saveSupplierAction(_: ActionState, form: FormData): Promise<ActionState> {
  let target = '';
  const result = await staffAction(async (actor) => {
    const input = parseForm(z.object({
      id: f.optId(), code: f.text(30), name: f.text(160), contactName: f.optText(120), phone: f.optText(40), email: f.optEmail(), address: f.optText(300),
      taxId: f.optText(60), paymentTerms: f.optText(200), leadTimeDays: f.optInt(0, 365), notes: f.optText(2000), isActive: f.bool(),
    }), form);
    const id = await saveSupplier(actor, input);
    // Création : on ouvre la fiche pour enchaîner sur un bon de commande.
    if (!input.id) target = `/admin/fournisseurs/${id}`;
    return input.id ? 'Fournisseur enregistré.' : 'Fournisseur créé.';
  });
  if (target) await redirectWithToast(target, result.message);
  return result;
}

export async function preferredSupplierAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, variantId } = parseForm(idSchema.extend({ variantId: f.id() }), form);
    await setPreferredSupplier(actor, id, variantId);
    return 'Fournisseur habituel enregistré.';
  });
}

export async function searchVariantsForPurchase(q: string) {
  return searchVariants(await getActor(), String(q).slice(0, 100), 8);
}

export async function createPurchaseOrderAction(_: ActionState, form: FormData): Promise<ActionState> {
  return andOpen(async (actor) => {
    const { supplierId } = parseForm(z.object({ supplierId: f.id() }), form);
    const po = await createPurchaseOrder(actor, supplierId);
    return { message: `Bon de commande ${po.number} créé.`, href: `/admin/achats/${po.id}` };
  });
}

export async function draftFromSuggestionsAction(_: ActionState, form: FormData): Promise<ActionState> {
  return andOpen(async (actor) => {
    const { supplierId } = parseForm(z.object({ supplierId: f.id() }), form);
    const po = await draftFromSuggestions(actor, supplierId);
    return { message: `Bon de commande ${po.number} préparé.`, href: `/admin/achats/${po.id}` };
  });
}

const draftLines = z.array(z.object({
  variantId: z.uuid(), quantity: z.number().int().min(1, 'Quantité invalide').max(100_000),
  // null : dernier prix d'achat connu chez ce fournisseur.
  unitCost: z.string().regex(/^\d{1,9}$/, 'Coût invalide').transform((v) => BigInt(v)).nullable(),
})).max(200);

export async function savePurchaseOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ expectedAt: f.optText(10), notes: f.optText(2000), lines: f.text(100_000), intent: z.enum(['save', 'send']) }), form);
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.lines);
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Lignes illisibles.');
    }
    const lines = draftLines.safeParse(parsed);
    if (!lines.success) throw new AppError('VALIDATION_FAILED', `Ligne : ${lines.error.issues[0]?.message ?? 'saisie invalide'}.`);
    if (input.expectedAt && !/^\d{4}-\d{2}-\d{2}$/.test(input.expectedAt)) throw new AppError('VALIDATION_FAILED', 'Date de livraison invalide.');
    await savePurchaseOrderDraft(actor, input.id, { expectedAt: input.expectedAt, notes: input.notes, lines: lines.data });
    if (input.intent === 'send') {
      await sendPurchaseOrder(actor, input.id);
      return 'Bon de commande enregistré et marqué envoyé.';
    }
    return 'Brouillon enregistré.';
  });
}

export async function receivePurchaseOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, notes } = parseForm(idSchema.extend({ notes: f.optText(1000) }), form);
    const quantities = new Map<string, number>();
    for (const [key, value] of form.entries()) {
      if (!key.startsWith('qty:') || typeof value !== 'string' || value.trim() === '') continue;
      const quantity = Number(value);
      if (!Number.isInteger(quantity) || quantity < 0) throw new AppError('VALIDATION_FAILED', 'Quantités reçues : nombres entiers attendus.');
      quantities.set(key.slice(4), quantity);
    }
    const receipt = await receivePurchaseOrder(actor, id, { quantities, notes });
    return `Réception ${receipt.number} enregistrée : stock mis à jour.`;
  });
}

export async function closePurchaseOrderAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, reason, op } = parseForm(idSchema.extend({ reason: f.optText(500), op: z.enum(['cancel', 'close']) }), form);
    if (op === 'cancel') await cancelPurchaseOrder(actor, id, reason ?? '');
    else await closePurchaseOrder(actor, id, reason ?? '');
    return op === 'cancel' ? 'Bon de commande annulé.' : 'Bon de commande clôturé.';
  });
}

/** Supprime un fournisseur sans historique, ou le désactive. */
export async function deleteSupplierAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteSupplier(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/fournisseurs', message);
  });
}

/** Supprime un bon de commande encore en brouillon (jamais envoyé au fournisseur). */
export async function deletePurchaseOrderDraftAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { number, supplierId } = await deletePurchaseOrderDraft(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast(`/admin/fournisseurs/${supplierId}`, `Brouillon ${number} supprimé.`);
  });
}
