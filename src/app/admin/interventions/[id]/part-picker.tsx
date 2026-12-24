'use client';

import { useEffect, useState } from 'react';
import { Package, Search } from 'lucide-react';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { addPartAction, searchVariantsForWorkshop } from '../actions';
import { formatNumber } from '@/platform/money';

type Variant = Awaited<ReturnType<typeof searchVariantsForWorkshop>>[number];
const fcfa = (v: string) => `${formatNumber(BigInt(v))}\u00a0FCFA`;
const field = 'min-h-11 w-full rounded-sm border border-steel-300 bg-white px-3';

/** Ajout d'une pièce : recherche dans le catalogue (stock visible), ou pièce hors catalogue pour le responsable. */
export function PartPicker({ interventionId, allowCustom }: { interventionId: string; allowCustom: boolean }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Variant | null>(null);
  const [results, setResults] = useState<{ q: string; rows: Variant[] }>({ q: '', rows: [] });
  const [custom, setCustom] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      searchVariantsForWorkshop(q).then((rows) => live && setResults({ q, rows })).catch(() => live && setResults({ q, rows: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);
  const rows = q.trim().length < 2 ? [] : results.rows;

  if (custom) {
    return (
      <ActionForm action={addPartAction} success="toast" resetOnSuccess className="flex flex-col gap-3 border-t border-steel-200 pt-4">
        <input type="hidden" name="id" value={interventionId} />
        <TextField label="Pièce hors catalogue" name="description" required />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Quantité" name="quantity" type="number" min={1} max={999} defaultValue={1} required />
          <TextField label="Prix unitaire HT (FCFA)" name="unitPrice" inputMode="numeric" required />
        </div>
        <div className="flex flex-wrap gap-2">
          <SubmitButton size="sm" variant="outline">Ajouter la pièce</SubmitButton>
          <button type="button" onClick={() => setCustom(false)} className="min-h-11 px-3 text-sm font-semibold text-blue-600">Chercher dans le catalogue</button>
        </div>
      </ActionForm>
    );
  }

  return (
    <div className="flex flex-col gap-3 border-t border-steel-200 pt-4">
      {picked ? (
        <ActionForm action={addPartAction} success="toast" className="flex flex-col gap-3">
          <input type="hidden" name="id" value={interventionId} />
          <input type="hidden" name="variantId" value={picked.id} />
          <p className="flex items-center gap-2 rounded-sm bg-steel-100 p-3">
            <Package size={18} strokeWidth={1.75} aria-hidden="true" className="text-blue-600" />
            <span className="flex flex-col"><span className="font-semibold">{picked.name}</span><span className="font-mono text-xs text-steel-500">{picked.sku} · {picked.available} en stock · {fcfa(picked.price)}</span></span>
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <TextField label="Quantité" name="quantity" type="number" min={1} max={999} defaultValue={1} required className="w-28" />
            <SubmitButton size="sm">Ajouter</SubmitButton>
            <button type="button" onClick={() => setPicked(null)} className="min-h-11 px-3 text-sm font-semibold text-blue-600">Changer</button>
          </div>
        </ActionForm>
      ) : (
        <>
          <label className="relative block">
            <span className="sr-only">Ajouter une pièce du catalogue</span>
            <Search size={18} strokeWidth={1.75} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-steel-500" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ajouter une pièce : nom, SKU, référence OEM" className={`${field} pl-10`} />
          </label>
          {rows.length > 0 && (
            <ul className="flex flex-col divide-y divide-steel-100 rounded-sm border border-steel-200">
              {rows.map((v) => (
                <li key={v.id}>
                  <button type="button" onClick={() => { setPicked(v); setQ(''); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-steel-100">
                    <span className="flex flex-col"><span className="font-semibold">{v.name}</span><span className="font-mono text-xs text-steel-500">{v.sku} · {v.available} en stock</span></span>
                    <span className="font-semibold tabular-nums">{fcfa(v.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {allowCustom && <button type="button" onClick={() => setCustom(true)} className="min-h-11 self-start text-sm font-semibold text-blue-600">Pièce hors catalogue…</button>}
        </>
      )}
    </div>
  );
}
