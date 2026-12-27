'use client';

import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Search, Trash2, UserRound, X } from 'lucide-react';
import { vatOn, vatRateLabel } from '@/platform/money/tax';
import { Alert, Card } from '@/ui/display';
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import { createBackofficeOrderAction, searchCustomersForOrder, searchVariantsForOrder } from '../actions';
import { formatNumber } from '@/platform/money';

type Variant = Awaited<ReturnType<typeof searchVariantsForOrder>>[number];
type Customer = Awaited<ReturnType<typeof searchCustomersForOrder>>[number];
interface Line { variant: Variant; quantity: number }

const fcfa = (value: bigint) => `${formatNumber(value)}\u00a0FCFA`;
const input = 'min-h-11 w-full rounded-sm border border-steel-300 bg-white pl-10 pr-3';

/** Recherche avec temporisation : une requête quand la saisie se stabilise. */
function useSearch<T>(fetcher: (q: string) => Promise<T[]>, q: string) {
  const [results, setResults] = useState<{ q: string; rows: T[] }>({ q: '', rows: [] });
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      fetcher(q).then((rows) => live && setResults({ q, rows })).catch(() => live && setResults({ q, rows: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [fetcher, q]);
  return q.trim().length < 2 ? [] : results.rows;
}

export function NewOrderForm({ onlineAvailable, canCollect, vatRateBps }: { onlineAvailable: boolean; canCollect: boolean; vatRateBps: number | null }) {
  const [customerQ, setCustomerQ] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [productQ, setProductQ] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [payment, setPayment] = useState<'cash_counter' | 'mobile_money_online' | 'on_account'>('cash_counter');
  const [collect, setCollect] = useState('');
  const customers = useSearch(searchCustomersForOrder, customer ? '' : customerQ);
  const variants = useSearch(searchVariantsForOrder, productQ);
  const net = useMemo(() => lines.reduce((s, l) => s + BigInt(l.variant.price) * BigInt(l.quantity), 0n), [lines]);
  const tax = vatOn(net, vatRateBps);
  const total = net + tax;

  const add = (variant: Variant) => {
    setLines((current) => {
      const existing = current.find((l) => l.variant.variantId === variant.variantId);
      return existing ? current.map((l) => (l === existing ? { ...l, quantity: Math.min(999, l.quantity + 1) } : l)) : [...current, { variant, quantity: 1 }];
    });
    setProductQ('');
  };
  const setQty = (variantId: string, quantity: number) =>
    setLines((current) => current.map((l) => (l.variant.variantId === variantId ? { ...l, quantity: Math.max(1, Math.min(999, quantity || 1)) } : l)));

  const credit = customer?.credit ?? null;
  const onAccount = payment === 'on_account' && !!credit;
  const overLimit = onAccount && credit.available !== null && total > BigInt(credit.available);
  const inStock = lines.every((l) => l.variant.availability === 'stock');
  const handOverAllowed = inStock && ((payment === 'cash_counter' && !!collect) || onAccount);
  const pick = (c: Customer | null) => {
    setCustomer(c);
    if (!c?.credit && payment === 'on_account') setPayment('cash_counter');
  };

  return (
    <ActionForm action={createBackofficeOrderAction} className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <input type="hidden" name="lines" value={JSON.stringify(lines.map((l) => ({ variantId: l.variant.variantId, quantity: l.quantity })))} />
      <input type="hidden" name="customerId" value={customer?.id ?? ''} />
      <div className="flex flex-col gap-5">
        <Card title="Client">
          {customer ? (
            <div className="flex items-center justify-between gap-3 rounded-sm bg-steel-100 p-3">
              <span className="flex items-center gap-3"><UserRound size={20} strokeWidth={1.75} aria-hidden="true" className="text-blue-600" />
                <span className="flex flex-col"><span className="font-semibold">{customer.name}</span><span className="text-sm text-steel-700">{[customer.phone, customer.email].filter(Boolean).join(' · ') || 'Sans coordonnées'}</span></span>
              </span>
              <button type="button" onClick={() => pick(null)} className="flex size-11 items-center justify-center rounded-sm hover:bg-steel-200" aria-label="Changer de client"><X size={18} aria-hidden="true" /></button>
            </div>
          ) : null}
          {customer && BigInt(customer.debt) > 0n && (
            <Alert tone="warning" title={`Ce client doit ${fcfa(BigInt(customer.debt))}`}>Reste à payer sur des factures : voyez avec lui avant une nouvelle vente à crédit.</Alert>
          )}
          {customer ? null : (
            <>
              <label className="relative block">
                <span className="sr-only">Rechercher un client</span>
                <Search size={18} strokeWidth={1.75} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-steel-500" />
                <input type="search" value={customerQ} onChange={(e) => setCustomerQ(e.target.value)} placeholder="Client existant : nom, téléphone, immatriculation" className={input} />
              </label>
              {customers.length > 0 && (
                <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
                  {customers.map((c) => (
                    <li key={c.id}><button type="button" onClick={() => { pick(c); setCustomerQ(''); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                      <span className="font-semibold">{c.name}</span><span className="text-sm text-steel-700">{c.phone ?? c.email ?? ''}</span>
                    </button></li>
                  ))}
                </ul>
              )}
              <p className="text-sm text-steel-700">Nouveau client ou client de passage :</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField label="Nom et prénom" name="contactName" autoComplete="off" />
                <TextField label="Téléphone" name="contactPhone" type="tel" autoComplete="off" hint="Pour le reçu et le suivi (SMS)." />
                <TextField label="E-mail (facultatif)" name="contactEmail" type="email" autoComplete="off" className="sm:col-span-2" />
              </div>
            </>
          )}
        </Card>

        <Card title={`Articles (${lines.reduce((n, l) => n + l.quantity, 0)})`}>
          <label className="relative block">
            <span className="sr-only">Ajouter un article</span>
            <Search size={18} strokeWidth={1.75} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-steel-500" />
            <input type="search" value={productQ} onChange={(e) => setProductQ(e.target.value)} placeholder="Ajouter : nom, SKU, code-barres, référence OEM" className={input} />
          </label>
          {variants.length > 0 && (
            <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
              {variants.map((v) => (
                <li key={v.variantId}><button type="button" onClick={() => add(v)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                  <span className="flex flex-col"><span className="font-semibold">{v.name}{v.label ? ` — ${v.label}` : ''}</span><span className="font-mono text-xs text-steel-500">{v.sku} · {v.availability === 'stock' ? `${v.available} en stock` : 'sur commande'}</span></span>
                  <span className="flex items-center gap-2 font-semibold tabular-nums">{fcfa(BigInt(v.price))}<Plus size={18} aria-hidden="true" className="text-blue-600" /></span>
                </button></li>
              ))}
            </ul>
          )}
          {lines.length === 0 ? <p className="text-sm text-steel-500">Aucun article. Recherchez un produit pour l’ajouter.</p> : (
            <ul className="flex flex-col divide-y divide-steel-100">
              {lines.map((l) => {
                const short = l.variant.availability === 'stock' && l.quantity > l.variant.available;
                return (
                  <li key={l.variant.variantId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <span className="flex min-w-0 flex-col"><span className="font-semibold">{l.variant.name}</span>
                      <span className="font-mono text-xs text-steel-500">{l.variant.sku} · {fcfa(BigInt(l.variant.price))}</span>
                      {short && <span className="text-xs font-semibold text-danger-700">Seulement {l.variant.available} en stock</span>}
                    </span>
                    <span className="flex items-center gap-2">
                      <button type="button" onClick={() => setQty(l.variant.variantId, l.quantity - 1)} className="flex size-11 items-center justify-center rounded-sm border border-steel-300" aria-label="Diminuer"><Minus size={16} aria-hidden="true" /></button>
                      <input type="number" min={1} max={999} value={l.quantity} onChange={(e) => setQty(l.variant.variantId, Number(e.target.value))} aria-label={`Quantité ${l.variant.name}`} className="min-h-11 w-16 rounded-sm border border-steel-300 text-center" />
                      <button type="button" onClick={() => setQty(l.variant.variantId, l.quantity + 1)} className="flex size-11 items-center justify-center rounded-sm border border-steel-300" aria-label="Augmenter"><Plus size={16} aria-hidden="true" /></button>
                      <span className="w-28 text-right font-semibold tabular-nums">{fcfa(BigInt(l.variant.price) * BigInt(l.quantity))}</span>
                      <button type="button" onClick={() => setLines((c) => c.filter((x) => x !== l))} className="flex size-11 items-center justify-center rounded-sm text-danger-700 hover:bg-danger-50" aria-label={`Retirer ${l.variant.name}`}><Trash2 size={18} aria-hidden="true" /></button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="flex flex-col gap-5">
        <Card title="Paiement et remise">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">Moyen de paiement</legend>
            <CheckboxField type="radio" name="paymentMethod" value="cash_counter" label="Au garage (espèces, carte…)" checked={payment === 'cash_counter'} onChange={() => setPayment('cash_counter')} />
            {onlineAvailable && <CheckboxField type="radio" name="paymentMethod" value="mobile_money_online" label="Mobile Money : lien envoyé au client" checked={payment === 'mobile_money_online'} onChange={() => { setPayment('mobile_money_online'); setCollect(''); }} />}
            {credit && <CheckboxField type="radio" name="paymentMethod" value="on_account" label={`Sur compte : paiement à ${credit.termsDays} jours`} checked={payment === 'on_account'} onChange={() => { setPayment('on_account'); setCollect(''); }} />}
          </fieldset>
          {onAccount && (
            <Alert tone={overLimit ? 'danger' : 'info'} title={overLimit ? 'Plafond de crédit dépassé' : 'Vente à crédit'}>
              {credit.available !== null ? `Disponible sur le plafond : ${fcfa(BigInt(credit.available))}. ` : 'Sans plafond. '}
              La facture est émise à la remise, payable sous {credit.termsDays} jours ; le client est relancé automatiquement.
            </Alert>
          )}
          {payment === 'cash_counter' && canCollect && (
            <SelectField label="Encaisser maintenant" name="collect" value={collect} onChange={(e) => setCollect(e.target.value)}
              options={[{ value: '', label: 'Non, plus tard' }, { value: 'cash_counter', label: 'Espèces' }, { value: 'card_terminal', label: 'Carte (TPE)' }, { value: 'bank_transfer', label: 'Virement' }, { value: 'other', label: 'Autre' }]} />
          )}
          {payment === 'cash_counter' && canCollect && !!collect && (
            <TextField label="Montant encaissé (FCFA)" name="collectAmount" inputMode="numeric" placeholder="Totalité"
              hint="Vide : la totalité. Un montant inférieur enregistre un acompte (reçu d’acompte) ; les articles restent alors au garage jusqu’au solde." />
          )}
          {handOverAllowed && <CheckboxField name="handOver" label="Remettre les articles maintenant (vente au comptoir)" hint={onAccount ? 'Le stock est sorti, la commande terminée et la facture émise.' : 'Le stock est sorti et la commande terminée.'} />}
          <TextField label="N° de bon de commande du client" name="purchaseOrderNumber" maxLength={60} hint="Facultatif (professionnels) : repris sur la facture et cherchable." />
          <TextField label="Note interne ou demande du client" name="note" />
          {vatRateBps ? (
            <dl className="flex flex-col gap-1 border-t border-steel-200 pt-3 text-sm">
              <div className="flex justify-between"><dt>Total HT</dt><dd className="tabular-nums">{fcfa(net)}</dd></div>
              <div className="flex justify-between"><dt>TVA {vatRateLabel(vatRateBps)}</dt><dd className="tabular-nums">{fcfa(tax)}</dd></div>
            </dl>
          ) : null}
          <div className="flex items-baseline justify-between border-t border-steel-200 pt-3">
            <span className="font-semibold">{vatRateBps ? 'Total TTC' : 'Total'}</span><span className="font-display text-2xl font-bold tabular-nums">{fcfa(total)}</span>
          </div>
          <p className="text-xs text-steel-500">Retrait au garage. Prix{vatRateBps ? ' hors taxes' : ''} relus au moment de l’enregistrement.</p>
          <SubmitButton size="lg" disabled={!lines.length || overLimit} pendingLabel="Enregistrement…">Enregistrer la commande</SubmitButton>
        </Card>
      </div>
    </ActionForm>
  );
}
