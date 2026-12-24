'use client';

import { useEffect, useMemo, useState } from 'react';
import { Package, Plus, Search, Trash2, Wrench } from 'lucide-react';
// Règles pures (sans accès serveur) : le calcul affiché est exactement celui qui sera enregistré.
import { LINE_TYPES, lineTotal, quantityHundredths, type QuoteLineType } from '@/modules/quotes/domain/quotes';
import { vatOn, vatRateLabel } from '@/platform/money/tax';
import { Card } from '@/ui/display';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { saveQuoteDraftAction, searchVariantsForQuote } from '../actions';
import { formatNumber } from '@/platform/money';

type Variant = Awaited<ReturnType<typeof searchVariantsForQuote>>[number];
export interface EditorLine { key: string; lineType: QuoteLineType; description: string; quantity: string; unitPrice: string; serviceId: string | null; variantId: string | null; sku?: string | null }
export interface EditorService { id: string; name: string; price: string | null }

const fcfa = (v: bigint) => `${v < 0n ? '−' : ''}${formatNumber(v < 0n ? -v : v)}\u00a0FCFA`;
const cell = 'min-h-11 w-full rounded-sm border border-steel-300 bg-white px-3';
let seq = 0;
const newKey = () => `l${Date.now()}-${seq++}`;

function safeTotal(l: EditorLine): bigint | null {
  if (quantityHundredths(l.quantity) === null || !/^\d{1,12}$/.test(l.unitPrice)) return null;
  return lineTotal({ lineType: l.lineType, quantity: l.quantity, unitPrice: BigInt(l.unitPrice) });
}

export function QuoteEditor({ quoteId, initial, validUntil, notes, services, taxRateBps }: {
  quoteId: string; initial: EditorLine[]; validUntil: string; notes: string | null; services: EditorService[]; taxRateBps: number | null;
}) {
  const [lines, setLines] = useState(initial);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ q: string; rows: Variant[] }>({ q: '', rows: [] });

  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      searchVariantsForQuote(q).then((rows) => live && setResults({ q, rows })).catch(() => live && setResults({ q, rows: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);
  const variants = q.trim().length < 2 ? [] : results.rows;

  const totals = useMemo(() => {
    const sum = (type: QuoteLineType) => lines.filter((l) => l.lineType === type).reduce((s, l) => s + (safeTotal(l) ?? 0n), 0n);
    const t = { labor: sum('labor'), parts: sum('part'), fees: sum('fee'), discount: -sum('discount') };
    return { ...t, grand: t.labor + t.parts + t.fees - t.discount };
  }, [lines]);

  const update = (key: string, patch: Partial<EditorLine>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = (line: Omit<EditorLine, 'key'>) => setLines((c) => [...c, { ...line, key: newKey() }]);
  const blank = (lineType: QuoteLineType) => add({ lineType, description: '', quantity: '1', unitPrice: '0', serviceId: null, variantId: null });
  const payload = JSON.stringify(lines.map(({ lineType, description, quantity, unitPrice, serviceId, variantId }) => ({ lineType, description, quantity, unitPrice: unitPrice || '0', serviceId, variantId })));

  return (
    <ActionForm action={saveQuoteDraftAction} success="toast" className="flex flex-col gap-5">
      <input type="hidden" name="id" value={quoteId} />
      <input type="hidden" name="lines" value={payload} />
      <Card title={`Lignes (${lines.length})`}>
        {lines.length === 0 && <p className="text-sm text-steel-500">Aucune ligne. Ajoutez une prestation, une pièce du catalogue, des frais ou une remise.</p>}
        <ul className="flex flex-col gap-3">
          {lines.map((l, i) => {
            const total = safeTotal(l);
            return (
              <li key={l.key} className="grid gap-2 rounded-sm border border-steel-200 p-3 sm:grid-cols-[8.5rem_minmax(0,1fr)_5.5rem_8rem_8rem_2.75rem] sm:items-end">
                <label className="flex flex-col gap-1 text-sm"><span className="font-semibold">Type</span>
                  <select value={l.lineType} onChange={(e) => update(l.key, { lineType: e.target.value as QuoteLineType, serviceId: e.target.value === 'part' ? null : l.serviceId })} className={cell} aria-label={`Type de la ligne ${i + 1}`}>
                    {Object.entries(LINE_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm"><span className="font-semibold">Désignation</span>
                  <input value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} className={cell} maxLength={300} aria-label={`Désignation de la ligne ${i + 1}`} />
                  {l.sku && <span className="font-mono text-xs text-steel-500">Réf. {l.sku}</span>}
                </label>
                <label className="flex flex-col gap-1 text-sm"><span className="font-semibold">Qté</span>
                  <input value={l.quantity} inputMode="decimal" onChange={(e) => update(l.key, { quantity: e.target.value })} className={`${cell} text-right tabular-nums`} aria-label={`Quantité de la ligne ${i + 1}`} aria-invalid={quantityHundredths(l.quantity) === null || undefined} />
                </label>
                <label className="flex flex-col gap-1 text-sm"><span className="font-semibold">{taxRateBps ? 'P.U. HT' : 'Prix unitaire'}</span>
                  <input value={l.unitPrice} inputMode="numeric" onChange={(e) => update(l.key, { unitPrice: e.target.value.replace(/\D/g, '') })} className={`${cell} text-right tabular-nums`} aria-label={`Prix unitaire de la ligne ${i + 1}`} />
                </label>
                <span className="flex min-h-11 items-center justify-end font-semibold tabular-nums">{total === null ? '—' : fcfa(total)}</span>
                <button type="button" onClick={() => setLines((c) => c.filter((x) => x.key !== l.key))} className="flex size-11 items-center justify-center rounded-sm text-danger-700 hover:bg-danger-50" aria-label={`Retirer la ligne ${i + 1}`}>
                  <Trash2 size={18} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>

        <div className="flex flex-col gap-3 border-t border-steel-200 pt-4">
          <div className="flex flex-wrap gap-2">
            {services.length > 0 && (
              <label className="flex min-w-60 flex-1 items-center gap-2">
                <Wrench size={18} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-blue-600" />
                <span className="sr-only">Ajouter une prestation</span>
                <select value="" onChange={(e) => {
                  const s = services.find((x) => x.id === e.target.value);
                  if (s) add({ lineType: 'labor', description: s.name, quantity: '1', unitPrice: s.price ?? '0', serviceId: s.id, variantId: null });
                }} className={cell}>
                  <option value="">Ajouter une prestation…</option>
                  {services.map((s) => <option key={s.id} value={s.id}>{s.name}{s.price ? ` — ${fcfa(BigInt(s.price))}` : ' — sur devis'}</option>)}
                </select>
              </label>
            )}
            <button type="button" onClick={() => blank('labor')} className="flex min-h-11 items-center gap-2 rounded-sm border border-steel-300 bg-white px-3 text-sm font-semibold hover:bg-steel-50"><Plus size={16} aria-hidden="true" />Main-d’œuvre</button>
            <button type="button" onClick={() => blank('part')} className="flex min-h-11 items-center gap-2 rounded-sm border border-steel-300 bg-white px-3 text-sm font-semibold hover:bg-steel-50"><Plus size={16} aria-hidden="true" />Pièce hors catalogue</button>
            <button type="button" onClick={() => blank('fee')} className="flex min-h-11 items-center gap-2 rounded-sm border border-steel-300 bg-white px-3 text-sm font-semibold hover:bg-steel-50"><Plus size={16} aria-hidden="true" />Frais</button>
            <button type="button" onClick={() => blank('discount')} className="flex min-h-11 items-center gap-2 rounded-sm border border-steel-300 bg-white px-3 text-sm font-semibold hover:bg-steel-50"><Plus size={16} aria-hidden="true" />Remise</button>
          </div>
          <label className="relative block">
            <span className="sr-only">Ajouter une pièce du catalogue</span>
            <Search size={18} strokeWidth={1.75} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-steel-500" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pièce du catalogue : nom, SKU, référence OEM" className={`${cell} pl-10`} />
          </label>
          {variants.length > 0 && (
            <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
              {variants.map((v) => (
                <li key={v.id}>
                  <button type="button" onClick={() => {
                    add({ lineType: 'part', description: v.name, quantity: '1', unitPrice: v.price, serviceId: null, variantId: v.id, sku: v.sku });
                    setQ('');
                  }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                    <span className="flex items-center gap-2"><Package size={18} strokeWidth={1.75} aria-hidden="true" className="text-steel-500" />
                      <span className="flex flex-col"><span className="font-semibold">{v.name}</span><span className="font-mono text-xs text-steel-500">{v.sku} · {v.available} en stock</span></span>
                    </span>
                    <span className="flex items-center gap-2 font-semibold tabular-nums">{fcfa(BigInt(v.price))}<Plus size={18} aria-hidden="true" className="text-blue-600" /></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 border-t border-steel-200 pt-3 text-sm">
          <div className="flex justify-between"><dt>Main-d’œuvre</dt><dd className="tabular-nums">{fcfa(totals.labor)}</dd></div>
          <div className="flex justify-between"><dt>Pièces</dt><dd className="tabular-nums">{fcfa(totals.parts)}</dd></div>
          {totals.fees > 0n && <div className="flex justify-between"><dt>Frais</dt><dd className="tabular-nums">{fcfa(totals.fees)}</dd></div>}
          {totals.discount > 0n && <div className="flex justify-between"><dt>Remise</dt><dd className="tabular-nums">{fcfa(-totals.discount)}</dd></div>}
          {taxRateBps ? (
            <>
              <div className="flex justify-between border-t border-steel-200 pt-1"><dt>Total HT</dt><dd className="tabular-nums">{fcfa(totals.grand)}</dd></div>
              <div className="flex justify-between"><dt>TVA {vatRateLabel(taxRateBps)}</dt><dd className="tabular-nums">{fcfa(vatOn(totals.grand, taxRateBps))}</dd></div>
            </>
          ) : null}
          <div className="mt-1 flex items-baseline justify-between border-t border-steel-200 pt-2">
            <dt className="font-semibold">{taxRateBps ? 'Total TTC' : 'Total'}</dt><dd className={`font-display text-2xl font-bold tabular-nums ${totals.grand < 0n ? 'text-danger-700' : ''}`}>{fcfa(totals.grand + vatOn(totals.grand, taxRateBps))}</dd>
          </div>
          {taxRateBps ? <p className="text-xs text-steel-500">TVA au taux en vigueur, figée à l’envoi du devis.</p> : null}
        </dl>
      </Card>

      <Card title="Envoi">
        <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <TextField label="Valable jusqu’au" name="validUntil" type="date" required defaultValue={validUntil} />
          <TextArea label="Message au client (facultatif)" name="notesToCustomer" rows={2} defaultValue={notes ?? ''} hint="Imprimé sur le devis : délais, conditions, pièces à commander…" />
        </div>
        <div className="flex flex-wrap gap-2">
          <SubmitButton variant="outline" name="intent" value="save" pendingLabel="Enregistrement…">Enregistrer le brouillon</SubmitButton>
          <SubmitButton name="intent" value="send" disabled={!lines.length} pendingLabel="Envoi…">Enregistrer et envoyer au client</SubmitButton>
        </div>
        <p className="text-sm text-steel-500">Une fois envoyée, cette version est figée. Pour la modifier, créez une nouvelle version.</p>
      </Card>
    </ActionForm>
  );
}
