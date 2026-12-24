'use client';

import { useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/ui/button';
import { Card } from '@/ui/display';
import { ActionForm, SubmitButton, type Option } from '@/ui/form';
import { cn } from '@/ui/cn';
import type { ProductPayload } from './actions';
import { saveProductAction } from './actions';

export interface VehicleTree {
  id: string; name: string;
  models: { id: string; name: string; engines: { id: string; label: string; yearFrom: number; yearTo: number | null }[] }[];
}
type Variant = ProductPayload['variants'][number];
type Compat = ProductPayload['compatibilities'][number];

const input = 'w-full min-h-11 rounded-sm border border-steel-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none disabled:bg-steel-100';
const emptyVariant = (): Variant => ({ id: null, sku: '', barcode: '', label: '', price: '', salePrice: '', saleStartsAt: '', saleEndsAt: '', availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null });

function Field({ label, children, className, hint }: { label: string; children: ReactNode; className?: string; hint?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1 text-sm font-semibold', className)}>
      {label}{children}{hint && <span className="text-xs font-normal text-steel-500">{hint}</span>}
    </label>
  );
}
const toInt = (v: string) => (v === '' ? null : Math.max(0, Math.trunc(Number(v))) || 0);

export function ProductEditor({ initial, categories, brands, vehicles, canEdit }: {
  initial: ProductPayload; categories: Option[]; brands: Option[]; vehicles: VehicleTree[]; canEdit: boolean;
}) {
  const [p, setP] = useState(initial);
  const set = <K extends keyof ProductPayload>(key: K, value: ProductPayload[K]) => setP((prev) => ({ ...prev, [key]: value }));
  const setVariant = (i: number, patch: Partial<Variant>) => set('variants', p.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const setCompat = (i: number, patch: Partial<Compat>) => set('compatibilities', p.compatibilities.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const multi = p.variants.length > 1;

  return (
    <ActionForm action={saveProductAction} success="toast" className="gap-5">
      <input type="hidden" name="payload" value={JSON.stringify(p)} />
      <fieldset disabled={!canEdit} className="contents">
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card title="Informations">
            <Field label="Nom du produit *"><input className={input} value={p.name} onChange={(e) => set('name', e.target.value)} required /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Catégorie *">
                <select className={input} value={p.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                  <option value="">Choisir…</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </Field>
              <Field label="Marque de la pièce">
                <select className={input} value={p.brandId ?? ''} onChange={(e) => set('brandId', e.target.value || null)}>
                  <option value="">Sans marque</option>{brands.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                </select>
              </Field>
              <Field label="État">
                <select className={input} value={p.condition} onChange={(e) => set('condition', e.target.value as ProductPayload['condition'])}>
                  <option value="new">Neuf</option><option value="used">Occasion</option><option value="refurbished">Reconditionné</option>
                </select>
              </Field>
              <Field label="Position sur le véhicule">
                <select className={input} value={p.axle ?? ''} onChange={(e) => set('axle', (e.target.value || null) as ProductPayload['axle'])}>
                  <option value="">Non concerné</option><option value="front">Avant</option><option value="rear">Arrière</option>
                </select>
              </Field>
            </div>
            <Field label="Description courte" hint="Affichée sous le nom, 300 caractères maximum."><textarea className={cn(input, 'py-2')} rows={2} maxLength={300} value={p.shortDescription ?? ''} onChange={(e) => set('shortDescription', e.target.value)} /></Field>
            <Field label="Description" hint="Texte simple : paragraphes séparés par une ligne vide, listes avec « - », titres avec « ## ».">
              <textarea className={cn(input, 'py-2')} rows={8} value={p.description ?? ''} onChange={(e) => set('description', e.target.value)} />
            </Field>
            <Field label="Garantie" hint="Laissez vide tant que la garantie n’est pas confirmée par le fournisseur."><input className={input} value={p.warranty ?? ''} onChange={(e) => set('warranty', e.target.value)} /></Field>
          </Card>
          <Card title="Publication">
            <Field label="Statut">
              <select className={input} value={p.status} onChange={(e) => set('status', e.target.value as ProductPayload['status'])}>
                <option value="draft">Brouillon (non visible)</option><option value="published">Publié</option><option value="archived">Archivé</option>
              </select>
            </Field>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-blue-600" checked={p.isFeatured} onChange={(e) => set('isFeatured', e.target.checked)} />Mettre en avant sur l’accueil</label>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-blue-600" checked={p.isUniversal} onChange={(e) => set('isUniversal', e.target.checked)} />Convient à tous les véhicules</label>
            <Field label="Étiquette « Nouveau » jusqu’au"><input type="date" className={input} value={typeof p.newUntil === 'string' ? p.newUntil : ''} onChange={(e) => set('newUntil', e.target.value)} /></Field>
            {canEdit && <SubmitButton>Enregistrer</SubmitButton>}
          </Card>
        </div>

        <Card title={multi ? 'Déclinaisons et prix' : 'Référence et prix'} action={<Button size="sm" variant="neutral" onClick={() => set('variants', [...p.variants, emptyVariant()])}><Plus size={16} />Ajouter une déclinaison</Button>}>
          {p.variants.map((v, i) => (
            <div key={v.id ?? `n${i}`} className="grid gap-3 border-b border-steel-100 pb-4 last:border-0 last:pb-0 sm:grid-cols-2 lg:grid-cols-6">
              {multi && <Field label="Déclinaison *" className="lg:col-span-2"><input className={input} placeholder="ex. 5 L, Gauche" value={v.label ?? ''} onChange={(e) => setVariant(i, { label: e.target.value })} /></Field>}
              <Field label="SKU *"><input className={cn(input, 'font-mono uppercase')} value={v.sku} onChange={(e) => setVariant(i, { sku: e.target.value })} /></Field>
              <Field label="Code-barres"><input className={cn(input, 'font-mono')} value={v.barcode ?? ''} onChange={(e) => setVariant(i, { barcode: e.target.value })} /></Field>
              <Field label="Prix HT (FCFA) *"><input className={input} inputMode="numeric" value={v.price} onChange={(e) => setVariant(i, { price: e.target.value.replace(/\D/g, '') })} /></Field>
              <Field label="Prix promo HT"><input className={input} inputMode="numeric" value={v.salePrice ?? ''} onChange={(e) => setVariant(i, { salePrice: e.target.value.replace(/\D/g, '') })} /></Field>
              <Field label="Promo du"><input type="date" className={input} value={v.saleStartsAt ?? ''} onChange={(e) => setVariant(i, { saleStartsAt: e.target.value })} /></Field>
              <Field label="au"><input type="date" className={input} value={v.saleEndsAt ?? ''} onChange={(e) => setVariant(i, { saleEndsAt: e.target.value })} /></Field>
              <Field label="Disponibilité">
                <select className={input} value={v.availability} onChange={(e) => setVariant(i, { availability: e.target.value as Variant['availability'] })}>
                  <option value="stock">Selon le stock</option><option value="on_order">Sur commande</option><option value="preorder">Précommande</option><option value="unavailable">Indisponible</option>
                </select>
              </Field>
              <Field label="Délai (jours)" hint="Sur commande"><input className={input} inputMode="numeric" value={v.leadTimeDays ?? ''} onChange={(e) => setVariant(i, { leadTimeDays: toInt(e.target.value) })} /></Field>
              <Field label="Seuil d’alerte"><input className={input} inputMode="numeric" value={v.lowStockThreshold ?? ''} onChange={(e) => setVariant(i, { lowStockThreshold: toInt(e.target.value) })} /></Field>
              <Field label="Poids (g)" hint="Frais de livraison"><input className={input} inputMode="numeric" value={v.weightG ?? ''} onChange={(e) => setVariant(i, { weightG: toInt(e.target.value) })} /></Field>
              {multi && <div className="flex items-end"><Button size="sm" variant="neutral" onClick={() => set('variants', p.variants.filter((_, j) => j !== i))}><Trash2 size={16} />Retirer</Button></div>}
            </div>
          ))}
          <p className="text-sm text-steel-500">Le stock se gère dans Stock. Une déclinaison retirée est archivée : l’historique des commandes est conservé.</p>
        </Card>

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Card title="Références OEM">
            <Field label="Une référence par ligne" hint="Recherchées avec ou sans espaces ni tirets.">
              <textarea className={cn(input, 'py-2 font-mono')} rows={5} value={p.oemNumbers.join('\n')} onChange={(e) => set('oemNumbers', e.target.value.split('\n').map((s) => s.trim()).filter(Boolean))} />
            </Field>
          </Card>
          <Card title="Caractéristiques" action={<Button size="sm" variant="neutral" onClick={() => set('specs', [...p.specs, { label: '', value: '' }])}><Plus size={16} />Ajouter</Button>}>
            {p.specs.length === 0 && <p className="text-sm text-steel-500">Ex. Diamètre : 296 mm, Viscosité : 10W-40.</p>}
            {p.specs.map((s, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label="Libellé" className="flex-1"><input className={input} value={s.label} onChange={(e) => set('specs', p.specs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
                <Field label="Valeur" className="flex-1"><input className={input} value={s.value} onChange={(e) => set('specs', p.specs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} /></Field>
                <button type="button" aria-label="Retirer" className="flex size-11 items-center justify-center text-danger-600" onClick={() => set('specs', p.specs.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
              </div>
            ))}
          </Card>
        </div>

        <Card title="Véhicules compatibles" action={<Button size="sm" variant="neutral" onClick={() => set('compatibilities', [...p.compatibilities, { makeId: '', modelId: null, engineId: null, yearFrom: null, yearTo: null, notes: '', verified: false }])}><Plus size={16} />Ajouter</Button>}>
          <p className="text-sm text-steel-500">Le client ne voit « Compatible » que pour une ligne <strong>vérifiée</strong>. Sinon il voit « À confirmer ». Laissez modèle ou motorisation vides pour couvrir toute la marque ou tout le modèle.</p>
          {p.compatibilities.map((c, i) => {
            const make = vehicles.find((m) => m.id === c.makeId);
            const model = make?.models.find((m) => m.id === c.modelId);
            return (
              <div key={i} className="grid gap-3 border-b border-steel-100 pb-4 last:border-0 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto_auto]">
                <Field label="Marque"><select className={input} value={c.makeId} onChange={(e) => setCompat(i, { makeId: e.target.value, modelId: null, engineId: null })}><option value="">Choisir…</option>{vehicles.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
                <Field label="Modèle"><select className={input} value={c.modelId ?? ''} onChange={(e) => setCompat(i, { modelId: e.target.value || null, engineId: null })}><option value="">Tous</option>{make?.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
                <Field label="Motorisation"><select className={input} value={c.engineId ?? ''} onChange={(e) => setCompat(i, { engineId: e.target.value || null })}><option value="">Toutes</option>{model?.engines.map((m) => <option key={m.id} value={m.id}>{m.label} ({m.yearFrom}–{m.yearTo ?? '…'})</option>)}</select></Field>
                <Field label="De (année)"><input className={input} inputMode="numeric" value={c.yearFrom ?? ''} onChange={(e) => setCompat(i, { yearFrom: toInt(e.target.value) })} /></Field>
                <Field label="À (année)"><input className={input} inputMode="numeric" value={c.yearTo ?? ''} onChange={(e) => setCompat(i, { yearTo: toInt(e.target.value) })} /></Field>
                <label className="flex min-h-11 items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" className="size-5 accent-success-600" checked={c.verified} onChange={(e) => setCompat(i, { verified: e.target.checked })} />Vérifiée</label>
                <button type="button" aria-label="Retirer la ligne" className="flex size-11 items-center justify-center self-end text-danger-600" onClick={() => set('compatibilities', p.compatibilities.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
                <Field label="Note (visible du client)" className="sm:col-span-2 lg:col-span-7"><input className={input} value={c.notes ?? ''} onChange={(e) => setCompat(i, { notes: e.target.value })} placeholder="ex. sauf version 4x4" /></Field>
              </div>
            );
          })}
        </Card>
        {canEdit && <SubmitButton className="self-start">Enregistrer le produit</SubmitButton>}
      </fieldset>
    </ActionForm>
  );
}
