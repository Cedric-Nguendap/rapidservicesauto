'use client';

import { useState, type FormEvent } from 'react';
import { Minus, Plus, Printer, Trash2 } from 'lucide-react';
import {
  OFFLINE_METHODS, provisionalReference, saleTotal, searchLocal, type OfflineCustomer, type OfflineOperation, type OfflineProduct, type OfflineSnapshot,
} from '@/modules/offline/domain/operations';
import { vatRateLabel } from '@/platform/money/tax';
import { normalizePhone } from '@/platform/validation';
import { Button } from '@/ui/button';
import { Alert, Card, fcfa, formatDateTime } from '@/ui/display';
import { SelectField, TextField } from '@/ui/form';
import { METHOD_LABELS } from '../describe';
import type { Submit } from './offline-app';
import { SearchBox } from './search-box';

interface Line { product: OfflineProduct; quantity: number }
type Sale = Extract<OfflineOperation, { type: 'sale' }>;
const fullName = (p: OfflineProduct) => (p.label ? `${p.name} — ${p.label}` : p.name);
export const productFields = (p: OfflineProduct) => [p.name, p.label, p.sku, p.barcode, p.oem];
const square = 'flex size-11 items-center justify-center rounded-sm';

/** Vente au comptoir : encaissée et remise tout de suite, envoyée au retour de la connexion. */
export function SaleTab({ snapshot, stock, submit }: { snapshot: OfflineSnapshot; stock: Map<string, number>; submit: Submit }) {
  const [sold, setSold] = useState<Sale | null>(null);
  if (sold) return <ProvisionalReceipt sale={sold} customers={snapshot.customers} onNext={() => setSold(null)} />;
  return <SaleForm snapshot={snapshot} stock={stock} submit={submit} onSold={setSold} />;
}

function SaleForm({ snapshot, stock, submit, onSold }: { snapshot: OfflineSnapshot; stock: Map<string, number>; submit: Submit; onSold: (sale: Sale) => void }) {
  const [productQ, setProductQ] = useState('');
  const [customerQ, setCustomerQ] = useState('');
  const [customer, setCustomer] = useState<OfflineCustomer | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const payloadLines = lines.map(({ product, quantity }) => ({ variantId: product.id, name: fullName(product), quantity, unitPrice: product.price }));
  const products = productQ.trim().length > 1 ? searchLocal(snapshot.products.filter((p) => p.inStock), productQ, productFields, 10) : [];
  const customers = customerQ.trim().length > 1 ? searchLocal(snapshot.customers, customerQ, (c) => [c.name, c.phone, c.plates], 6) : [];

  const setQuantity = (id: string, quantity: number) =>
    setLines((all) => all.map((l) => (l.product.id === id ? { ...l, quantity: Math.max(1, Math.min(999, Math.trunc(quantity) || 1)) } : l)));
  const add = (product: OfflineProduct) => {
    setLines((all) => (all.some((l) => l.product.id === product.id)
      ? all.map((l) => (l.product.id === product.id ? { ...l, quantity: Math.min(999, l.quantity + 1) } : l))
      : [...all, { product, quantity: 1 }]));
    setProductQ('');
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim() || null;
    const phone = text('contactPhone');
    const found: Record<string, string> = {};
    // Mêmes exigences que le serveur : une vente complète ici ne sera pas refusée pour une coordonnée manquante.
    if (!customer && !text('contactName')) found.contactName = 'Nom obligatoire';
    if (!customer?.phone && !phone) found.contactPhone = 'Téléphone obligatoire';
    if (phone && !normalizePhone(phone)) found.contactPhone = 'Numéro invalide, par ex. 077 00 00 00';
    setErrors(found);
    if (Object.keys(found).length || !lines.length) return;
    setSaving(true);
    try {
      const operation = await submit('sale', {
        customerId: customer?.id ?? null, contactName: text('contactName'), contactPhone: phone, lines: payloadLines, vatRateBps: snapshot.vatRateBps ?? null,
        method: form.get('method') as (typeof OFFLINE_METHODS)[number], note: text('note'),
      });
      onSold(operation as Sale);
    } catch {
      setErrors({ form: 'Vente NON enregistrée : l’appareil n’a pas pu l’écrire. Réessayez ou notez-la sur papier.' });
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-5">
        <Card title="Articles">
          <SearchBox label="Ajouter un article" placeholder="Nom, SKU, code-barres, référence OEM" value={productQ} onChange={setProductQ} />
          {products.length > 0 && (
            <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
              {products.map((p) => (
                <li key={p.id}><button type="button" onClick={() => add(p)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                  <span className="flex min-w-0 flex-col"><span className="font-semibold">{fullName(p)}</span><span className="font-mono text-xs text-steel-500">{p.sku} · {stock.get(p.id)} en stock</span></span>
                  <span className="font-semibold tabular-nums">{fcfa(p.price)}</span>
                </button></li>
              ))}
            </ul>
          )}
          {productQ.trim().length > 1 && !products.length && <p className="text-sm text-steel-700">Aucun article en stock ne correspond.</p>}
          {!lines.length && <p className="text-sm text-steel-500">Recherchez un produit pour l’ajouter.</p>}
          <ul className="flex flex-col divide-y divide-steel-100">
            {lines.map(({ product, quantity }) => (
              <li key={product.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex min-w-0 flex-1 basis-48 flex-col"><span className="font-semibold">{fullName(product)}</span><span className="text-sm text-steel-700 tabular-nums">{fcfa(product.price)}</span>
                  {quantity > (stock.get(product.id) ?? 0) && <span className="text-xs font-semibold text-danger-700">Plus que le stock connu ({stock.get(product.id)}) : la vente sera à vérifier.</span>}
                </span>
                <span className="flex items-center gap-2">
                  <button type="button" onClick={() => setQuantity(product.id, quantity - 1)} className={`${square} border border-steel-300`} aria-label={`Diminuer ${product.name}`}><Minus size={16} aria-hidden="true" /></button>
                  <input type="number" min={1} max={999} value={quantity} onChange={(e) => setQuantity(product.id, Number(e.target.value))} aria-label={`Quantité ${product.name}`} className="min-h-11 w-16 rounded-sm border border-steel-300 text-center" />
                  <button type="button" onClick={() => setQuantity(product.id, quantity + 1)} className={`${square} border border-steel-300`} aria-label={`Augmenter ${product.name}`}><Plus size={16} aria-hidden="true" /></button>
                  <button type="button" onClick={() => setLines((all) => all.filter((l) => l.product.id !== product.id))} className={`${square} text-danger-700 hover:bg-danger-50`} aria-label={`Retirer ${product.name}`}><Trash2 size={18} aria-hidden="true" /></button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Client">
          {customer ? (
            <div className="flex items-center justify-between gap-3 rounded-sm bg-steel-100 p-3">
              <span className="flex flex-col"><strong>{customer.name}</strong><span className="text-sm text-steel-700">{customer.phone ?? 'Sans téléphone'}</span></span>
              <Button variant="link" size="sm" onClick={() => setCustomer(null)}>Changer</Button>
            </div>
          ) : (
            <>
              {snapshot.customers.length > 0 && <SearchBox label="Rechercher un client" placeholder="Client existant : nom, téléphone, immatriculation" value={customerQ} onChange={setCustomerQ} />}
              {customers.length > 0 && (
                <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
                  {customers.map((c) => (
                    <li key={c.id}><button type="button" onClick={() => { setCustomer(c); setCustomerQ(''); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                      <span className="font-semibold">{c.name}</span><span className="text-sm text-steel-700">{c.phone}</span>
                    </button></li>
                  ))}
                </ul>
              )}
              <TextField label="Nom et prénom" name="contactName" autoComplete="off" error={errors.contactName} required />
            </>
          )}
          {!customer?.phone && <TextField label="Téléphone" name="contactPhone" type="tel" autoComplete="off" error={errors.contactPhone} required />}
        </Card>
      </div>
      <Card title="Encaissement">
        <SelectField label="Moyen de paiement" name="method" options={OFFLINE_METHODS.map((m) => ({ value: m, label: METHOD_LABELS[m] }))} />
        <TextField label="Note (facultatif)" name="note" maxLength={300} />
        <p className="flex items-baseline justify-between border-t border-steel-200 pt-3"><span className="font-semibold">{snapshot.vatRateBps ? `Total TTC (TVA ${vatRateLabel(snapshot.vatRateBps)})` : 'Total'}</span><span className="font-display text-2xl font-bold tabular-nums">{fcfa(saleTotal(payloadLines, snapshot.vatRateBps ?? null))}</span></p>
        <p className="text-sm text-steel-700">Le client paie et repart avec les articles. Le reçu officiel est créé au retour de la connexion.</p>
        {errors.form && <Alert tone="danger">{errors.form}</Alert>}
        <Button type="submit" size="lg" disabled={!lines.length || saving}>{saving ? 'Enregistrement…' : 'Enregistrer la vente'}</Button>
      </Card>
    </form>
  );
}

function ProvisionalReceipt({ sale, customers, onNext }: { sale: Sale; customers: OfflineCustomer[]; onNext: () => void }) {
  const { lines, method, contactName, customerId, vatRateBps } = sale.payload;
  const name = contactName ?? customers.find((c) => c.id === customerId)?.name;
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
      <Card title="Bon provisoire">
        <p className="text-sm">Rapide Services Auto · {formatDateTime(new Date(sale.performedAt))}</p>
        <p><strong className="font-mono">{provisionalReference(sale.id)}</strong>{name && <> · {name}</>}</p>
        <ul className="flex flex-col divide-y divide-steel-100 border-y border-steel-200">
          {lines.map((l) => (
            <li key={l.variantId} className="flex justify-between gap-3 py-2 text-sm"><span>{l.quantity} × {l.name}</span><span className="flex-none tabular-nums">{fcfa(BigInt(l.unitPrice) * BigInt(l.quantity))}</span></li>
          ))}
        </ul>
        {vatRateBps ? <p className="flex justify-between text-sm"><span>Dont TVA {vatRateLabel(vatRateBps)}</span><span className="tabular-nums">{fcfa(saleTotal(lines, vatRateBps) - saleTotal(lines))}</span></p> : null}
        <p className="flex justify-between font-bold"><span>Payé ({METHOD_LABELS[method].toLowerCase()})</span><span className="tabular-nums">{fcfa(saleTotal(lines, vatRateBps))}</span></p>
        <p className="text-xs text-steel-700">Ce bon n’est ni un reçu ni une facture. Le reçu officiel est établi dès le retour de la connexion.</p>
      </Card>
      <div className="flex flex-wrap gap-3 print:hidden">
        <Button onClick={onNext}>Nouvelle vente</Button>
        <Button variant="outline" onClick={() => window.print()}><Printer size={18} aria-hidden="true" />Imprimer</Button>
      </div>
    </div>
  );
}
