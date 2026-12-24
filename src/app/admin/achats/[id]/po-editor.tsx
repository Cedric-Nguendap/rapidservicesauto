'use client';

import { useEffect, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { savePurchaseOrderAction, searchVariantsForPurchase } from '../../fournisseurs/actions';
import { formatNumber } from '@/platform/money';

type Variant = Awaited<ReturnType<typeof searchVariantsForPurchase>>[number];
export type EditorLine = { variantId: string; description: string; sku: string; quantity: string; unitCost: string };

const field = 'min-h-11 w-full rounded-sm border border-steel-300 bg-white px-3';
const fcfa = (v: number) => `${formatNumber(v)}\u00a0FCFA`;
const toInt = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

/** Lignes d'un bon de commande en brouillon : recherche dans le catalogue, quantité, coût d'achat unitaire. */
export function PurchaseOrderEditor({ id, lines: initial, expectedAt, notes }: { id: string; lines: EditorLine[]; expectedAt: string | null; notes: string | null }) {
  const [lines, setLines] = useState(initial);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ q: string; rows: Variant[] }>({ q: '', rows: [] });

  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      searchVariantsForPurchase(q).then((rows) => live && setResults({ q, rows })).catch(() => live && setResults({ q, rows: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);
  const rows = q.trim().length < 2 ? [] : results.rows.filter((r) => !lines.some((l) => l.variantId === r.id));

  const update = (variantId: string, patch: Partial<EditorLine>) => setLines((ls) => ls.map((l) => (l.variantId === variantId ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (toInt(l.quantity) || 0) * (toInt(l.unitCost) || 0), 0);
  // Coût vide : le serveur reprend le dernier prix d'achat connu chez ce fournisseur (sinon 0).
  const payload = lines.map((l) => ({ variantId: l.variantId, quantity: toInt(l.quantity), unitCost: l.unitCost.trim() === '' ? null : l.unitCost.trim() }));

  return (
    <ActionForm action={savePurchaseOrderAction} success="toast" className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />
      {lines.length === 0 && <p className="text-sm text-steel-500">Aucun article : cherchez-les ci-dessous.</p>}
      <ul className="flex flex-col divide-y divide-steel-100">
        {lines.map((l) => (
          <li key={l.variantId} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_6rem_9rem_8rem_auto] sm:items-end">
            <span className="flex min-w-0 flex-col"><span className="font-semibold">{l.description}</span><span className="font-mono text-xs text-steel-500">{l.sku}</span></span>
            <label className="flex flex-col gap-1 text-sm font-semibold">Quantité
              <input value={l.quantity} onChange={(e) => update(l.variantId, { quantity: e.target.value })} inputMode="numeric" required className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">Coût unitaire
              <input value={l.unitCost} onChange={(e) => update(l.variantId, { unitCost: e.target.value })} inputMode="numeric" className={field} placeholder="Dernier prix" />
            </label>
            <span className="text-right font-semibold tabular-nums sm:pb-3">{fcfa((toInt(l.quantity) || 0) * (toInt(l.unitCost) || 0))}</span>
            <button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.variantId !== l.variantId))} aria-label={`Retirer ${l.description}`}
              className="flex min-h-11 min-w-11 items-center justify-center text-danger-600 hover:bg-steel-100">
              <Trash2 size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>

      <label className="relative block">
        <span className="sr-only">Ajouter un article</span>
        <Search size={18} strokeWidth={1.75} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-steel-500" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ajouter un article : nom, SKU, référence OEM" className={`${field} pl-10`} />
      </label>
      {rows.length > 0 && (
        <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
          {rows.map((v) => (
            <li key={v.id}>
              <button type="button" onClick={() => { setLines((ls) => [...ls, { variantId: v.id, description: v.name, sku: v.sku, quantity: '1', unitCost: '' }]); setQ(''); }}
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                <span className="flex flex-col"><span className="font-semibold">{v.name}</span><span className="font-mono text-xs text-steel-500">{v.sku} · {v.available} en stock</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-steel-100 p-3">
        <span className="text-sm">Total du bon</span>
        <span className="font-display text-2xl font-bold tabular-nums">{fcfa(total)}</span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Livraison prévue le" name="expectedAt" type="date" defaultValue={expectedAt ?? ''} />
        <TextArea label="Notes pour le fournisseur" name="notes" rows={2} defaultValue={notes ?? ''} />
      </div>
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="intent" value="save" variant="outline">Enregistrer le brouillon</SubmitButton>
        <SubmitButton name="intent" value="send" pendingLabel="Envoi…">Enregistrer et marquer envoyé</SubmitButton>
      </div>
    </ActionForm>
  );
}
