'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ActionForm, SubmitButton } from '@/ui/form';
import { invoiceInterventionAction } from '../actions';

type Extra = { key: number; lineType: 'labor' | 'fee' | 'discount'; description: string; quantity: string; unitPrice: string };
const TYPES = { labor: 'Main-d’œuvre', fee: 'Frais', discount: 'Remise' } as const;
const field = 'min-h-11 w-full rounded-sm border border-steel-300 bg-white px-3';

/** Montant d'une ligne en francs (aperçu ; le serveur recalcule). */
function amount(l: Extra): number {
  const q = Number(l.quantity.replace(',', '.'));
  const p = Number(l.unitPrice.replace(/\s/g, ''));
  if (!Number.isFinite(q) || !Number.isFinite(p)) return 0;
  return Math.round(q * p) * (l.lineType === 'discount' ? -1 : 1);
}
const fcfa = (v: number) => `${v.toLocaleString('fr-FR')} FCFA`;

/**
 * Émission de la facture : les lignes reprises (devis, pièces posées) sont affichées par la page ;
 * ce formulaire ajoute la main-d'œuvre, les frais ou une remise non prévus.
 */
export function InvoiceForm({ interventionId, baseTotal }: { interventionId: string; baseTotal: string }) {
  const [extras, setExtras] = useState<Extra[]>([]);
  const update = (key: number, patch: Partial<Extra>) => setExtras((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const total = Number(baseTotal) + extras.reduce((s, l) => s + amount(l), 0);
  const payload = extras.map(({ lineType, description, quantity, unitPrice }) => ({ lineType, description, quantity, unitPrice: unitPrice.replace(/\s/g, '') }));

  return (
    <ActionForm action={invoiceInterventionAction} success="toast" className="flex flex-col gap-3 border-t border-steel-200 pt-4">
      <input type="hidden" name="id" value={interventionId} />
      <input type="hidden" name="extras" value={JSON.stringify(payload)} />
      {extras.map((l, n) => (
        <fieldset key={l.key} className="grid gap-2 rounded-sm border border-steel-200 p-3 sm:grid-cols-[9rem_1fr_5rem_8rem_auto] sm:items-end">
          <legend className="sr-only">Ligne ajoutée {n + 1}</legend>
          <label className="flex flex-col gap-1 text-sm font-semibold">Type
            <select value={l.lineType} onChange={(e) => update(l.key, { lineType: e.target.value as Extra['lineType'] })} className={field}>
              {Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">Désignation
            <input value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} required maxLength={200} className={field} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">Qté
            <input value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} inputMode="decimal" required className={field} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">Prix TTC
            <input value={l.unitPrice} onChange={(e) => update(l.key, { unitPrice: e.target.value })} inputMode="numeric" required className={field} />
          </label>
          <button type="button" onClick={() => setExtras((rows) => rows.filter((r) => r.key !== l.key))} aria-label={`Supprimer la ligne ${n + 1}`}
            className="flex min-h-11 min-w-11 items-center justify-center text-danger-600 hover:bg-steel-100">
            <Trash2 size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </fieldset>
      ))}
      <button type="button" onClick={() => setExtras((rows) => [...rows, { key: Date.now(), lineType: 'labor', description: '', quantity: '1', unitPrice: '' }])}
        className="flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-blue-600">
        <Plus size={18} strokeWidth={1.75} aria-hidden="true" /> Ajouter une ligne (main-d’œuvre, frais, remise)
      </button>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-steel-100 p-3">
        <span className="text-sm">Total TTC de la facture</span>
        <span className="font-display text-2xl font-bold tabular-nums">{fcfa(total)}</span>
      </div>
      <SubmitButton pendingLabel="Émission…" className="self-start">Émettre la facture</SubmitButton>
    </ActionForm>
  );
}
