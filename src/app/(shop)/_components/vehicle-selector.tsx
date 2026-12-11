'use client';

import { useState, useTransition } from 'react';
import { ActionForm, SubmitButton } from '@/ui/form';
import { setVehicleAction } from '../actions';
import type { Option, SelectorData } from '../context';

const control = 'w-full min-h-12 rounded-sm border border-steel-300 bg-white px-3 text-base text-steel-900 focus:border-blue-600 focus:shadow-[0_0_0_3px_var(--color-blue-200)] focus:outline-none disabled:bg-steel-100 disabled:text-steel-500';

async function load<T>(query: string): Promise<T[]> {
  const response = await fetch(`/api/vehicules?${query}`);
  return response.ok ? response.json() : [];
}

/** Sélection en cascade : marque → modèle → année → motorisation (facultative). */
export function VehicleSelector({ makes, initial, suite, submitLabel = 'Voir les pièces compatibles' }: {
  makes: Option[]; initial: SelectorData | null; suite?: string; submitLabel?: string;
}) {
  const [makeId, setMakeId] = useState(initial?.makeId ?? '');
  const [modelId, setModelId] = useState(initial?.modelId ?? '');
  const [year, setYear] = useState(initial?.year?.toString() ?? '');
  const [engineId, setEngineId] = useState(initial?.engineId ?? '');
  const [models, setModels] = useState<Option[]>(initial?.models ?? []);
  const [years, setYears] = useState<number[]>(initial?.years ?? []);
  const [engines, setEngines] = useState<Option[]>(initial?.engines ?? []);
  const [loading, startLoading] = useTransition();

  const field = (id: string, label: string, value: string, options: Option[], onChange: (v: string) => void, placeholder: string, name: string) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      <select id={id} name={name} value={value} disabled={loading || (!options.length && !value)} onChange={(e) => onChange(e.target.value)} className={control}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );

  return (
    <ActionForm action={setVehicleAction} className="gap-4">
      {suite && <input type="hidden" name="suite" value={suite} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {field('v-make', '1. Marque', makeId, makes, (v) => {
          setMakeId(v); setModelId(''); setYear(''); setEngineId(''); setModels([]); setYears([]); setEngines([]);
          if (v) startLoading(async () => setModels(await load<Option>(`marque=${v}`)));
        }, 'Choisir…', 'makeId')}
        {field('v-model', '2. Modèle', modelId, models, (v) => {
          setModelId(v); setYear(''); setEngineId(''); setYears([]); setEngines([]);
          if (v) startLoading(async () => setYears(await load<number>(`modele=${v}`)));
        }, 'Choisir…', 'modelId')}
        {field('v-year', '3. Année', year, years.map((y) => ({ value: String(y), label: String(y) })), (v) => {
          setYear(v); setEngineId(''); setEngines([]);
          if (v) startLoading(async () => setEngines(await load<Option>(`modele=${modelId}&annee=${v}`)));
        }, 'Choisir…', 'year')}
        {field('v-engine', '4. Motorisation', engineId, engines, setEngineId, engines.length ? 'Je ne sais pas' : 'Choisir…', 'engineId')}
      </div>
      <SubmitButton size="md" disabled={!makeId || !modelId} pendingLabel="Recherche…">{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
