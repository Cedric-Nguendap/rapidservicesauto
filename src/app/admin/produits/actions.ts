'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { addProductImages, commitImport, deleteProduct, previewImport, saveProduct, updateProductImage, type ImportType } from '@/modules/catalog';
import { AppError } from '@/platform/errors';
import { parseForm, validate, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const money = z.string().regex(/^\d{1,12}$/, 'Montant entier en FCFA').transform(BigInt);
const optMoney = z.string().optional().transform((v) => (v ? v : undefined)).pipe(money.optional()).transform((v) => v ?? null);
const optInt = z.union([z.number().int().min(0), z.null()]).default(null);
const optDate = z.string().optional().transform((v) => (v ? new Date(v) : null));
const optText = z.string().trim().max(2000).optional().transform((v) => v || null);

const productSchema = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(2, 'Nom obligatoire').max(200),
  shortDescription: optText,
  description: z.string().max(50_000).optional().transform((v) => v || null),
  categoryId: z.uuid({ error: 'Catégorie obligatoire' }),
  brandId: z.uuid().nullable(),
  condition: z.enum(['new', 'used', 'refurbished']),
  axle: z.enum(['front', 'rear']).nullable(),
  isUniversal: z.boolean(),
  warranty: optText,
  specs: z.array(z.object({ label: z.string().trim().max(80), value: z.string().trim().max(200) })).max(40),
  status: z.enum(['draft', 'published', 'archived']),
  isFeatured: z.boolean(),
  newUntil: optDate,
  variants: z.array(z.object({
    id: z.uuid().nullable(),
    sku: z.string().trim().min(2, 'SKU obligatoire').max(60).regex(/^[A-Za-z0-9._\-/]+$/, 'SKU : lettres, chiffres, - . _ /'),
    barcode: optText, label: optText, price: money, salePrice: optMoney, saleStartsAt: optDate, saleEndsAt: optDate,
    availability: z.enum(['stock', 'on_order', 'preorder', 'unavailable']), leadTimeDays: optInt, lowStockThreshold: optInt, weightG: optInt,
  })).min(1).max(50),
  oemNumbers: z.array(z.string().trim().min(1).max(60)).max(100),
  compatibilities: z.array(z.object({
    makeId: z.uuid({ error: 'Marque obligatoire' }), modelId: z.uuid().nullable(), engineId: z.uuid().nullable(),
    yearFrom: z.number().int().min(1950).max(2100).nullable(), yearTo: z.number().int().min(1950).max(2100).nullable(), notes: optText, verified: z.boolean(),
  })).max(500),
  relations: z.array(z.object({ relatedId: z.uuid(), type: z.enum(['related', 'complementary', 'substitute']) })).max(50),
});
export type ProductPayload = z.input<typeof productSchema>;

export async function saveProductAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    let json: unknown;
    try {
      json = JSON.parse(String(form.get('payload')));
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Formulaire illisible.');
    }
    const input = validate(productSchema, json);
    const id = await saveProduct(actor, input);
    if (!input.id) await redirectWithToast(`/admin/produits/${id}?cree=1`, 'Produit créé.');
    return 'Produit enregistré.';
  });
}

export async function addImagesAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const files = form.getAll('images').filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) throw new AppError('VALIDATION_FAILED', 'Choisissez au moins une image.', { fieldErrors: { images: 'Aucune image' } });
    await addProductImages(actor, String(form.get('productId')), files.slice(0, 10));
    return `${files.length} image(s) ajoutée(s).`;
  });
}

export async function imageAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), action: z.enum(['first', 'delete', 'alt']), alt: f.optText(200) }), form);
    await updateProductImage(actor, input.id, input.action, input.alt ?? undefined);
    return input.action === 'delete' ? 'Image supprimée.' : 'Image mise à jour.';
  });
}

export async function previewImportAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const type = z.enum(['products', 'vehicles', 'compatibilities']).parse(form.get('type')) as ImportType;
    const file = form.get('file');
    if (!(file instanceof File) || !file.size) throw new AppError('VALIDATION_FAILED', 'Choisissez un fichier.', { fieldErrors: { file: 'Fichier obligatoire' } });
    redirect(`/admin/produits/import/${await previewImport(actor, type, file)}`);
  });
}

export async function commitImportAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const count = await commitImport(actor, parseForm(z.object({ id: f.id() }), form).id);
    return `${count} ligne(s) importée(s).`;
  });
}

/** Supprime le produit, ou l'archive s'il a un historique (ventes, stock, achats). */
export async function deleteProductAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { message } = await deleteProduct(actor, parseForm(z.object({ id: f.id() }), form).id);
    redirectWithToast('/admin/produits', message);
  });
}
