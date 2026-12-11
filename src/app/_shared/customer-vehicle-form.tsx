'use client';

import { useState, useTransition } from 'react';
import { ActionForm, SubmitButton, TextField, type FormAction } from '@/ui/form';

interface Option { value: string; label: string }
export interface VehicleValues {
  id: string; makeId: string | null; modelId: string | null; engineId: string | null; makeText: string | null; modelText: string | null; year: number | null;
  fuel: string | null; registrationPlate: string | null; vin: string | null; nickname: string | null; mileage: number | null;
}

const FUELS: Option[] = [
  { value: 'petrol', label: 'Essence' }, { value: 'diesel', label: 'Diesel' }, { value: 'hybrid', label: 'Hybride' },
  { value: 'electric', label: 'Électrique' }, { value: 'lpg', label: 'GPL' }, { value: 'other', label: 'Autre' },
];
const OTHER = 'autre';
const control = 'w-full min-h-12 rounded-sm border border-steel-300 bg-white px-3 text-base text-steel-900 focus:border-blue-600 focus:shadow-[0_0_0_3px_var(--color-blue-200)] focus:outline-none disabled:bg-steel-100';

async function load<T>(query: string): Promise<T[]> {
  const response = await fetch(`/api/vehicules?${query}`);
  return response.ok ? response.json() : [];
}

function Select({ id, label, name, value, options, onChange, placeholder, disabled }: {
  id: string; label: string; name: string; value: string; options: Option[]; onChange: (v: string) => void; placeholder: string; disabled?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      <select id={id} name={name} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={control}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

/** Véhicule du client : choisi dans le référentiel (marque → modèle → motorisation) ou saisi librement. */
export function CustomerVehicleForm({ action, makes, values, initialModels = [], initialEngines = [], hidden = {} }: {
  action: FormAction; makes: Option[]; values?: VehicleValues | null; initialModels?: Option[]; initialEngines?: Option[]; hidden?: Record<string, string>;
}) {
  const uid = values?.id ?? 'nouveau';
  const [makeId, setMakeId] = useState(values?.makeId ?? (values?.makeText ? OTHER : ''));
  const [modelId, setModelId] = useState(values?.modelId ?? '');
  const [year, setYear] = useState(values?.year?.toString() ?? '');
  const [engineId, setEngineId] = useState(values?.engineId ?? '');
  const [models, setModels] = useState<Option[]>(initialModels);
  const [engines, setEngines] = useState<Option[]>(initialEngines);
  const [loading, start] = useTransition();
  const free = makeId === OTHER;

  const loadEngines = (model: string, y: string) => {
    setEngineId(''); setEngines([]);
    if (model && /^\d{4}$/.test(y)) start(async () => setEngines(await load<Option>(`modele=${model}&annee=${y}`)));
  };

  return (
    <ActionForm key={uid} action={action} success="toast" resetOnSuccess={!values} className="gap-4">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {values && <input type="hidden" name="id" value={values.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select id={`${uid}-make`} label="Marque" name={free ? '' : 'makeId'} value={makeId} placeholder="Choisir…" disabled={loading}
          options={[...makes, { value: OTHER, label: 'Autre marque (saisie libre)' }]}
          onChange={(v) => {
            setMakeId(v); setModelId(''); setModels([]); setEngineId(''); setEngines([]);
            if (v && v !== OTHER) start(async () => setModels(await load<Option>(`marque=${v}`)));
          }} />
        {free ? (
          <TextField label="Marque (saisie)" name="makeText" defaultValue={values?.makeText ?? ''} required />
        ) : (
          <Select id={`${uid}-model`} label="Modèle" name="modelId" value={modelId} options={models} placeholder="Choisir…" disabled={loading || !models.length}
            onChange={(v) => { setModelId(v); loadEngines(v, year); }} />
        )}
        {free && <TextField label="Modèle (saisie)" name="modelText" defaultValue={values?.modelText ?? ''} required />}
        <TextField label="Année" name="year" inputMode="numeric" value={year} maxLength={4}
          onChange={(e) => { const y = e.target.value.replace(/\D/g, ''); setYear(y); if (!free) loadEngines(modelId, y); }} />
        {!free && (
          <Select id={`${uid}-engine`} label="Motorisation" name="engineId" value={engineId} options={engines} placeholder={engines.length ? 'Je ne sais pas' : '—'}
            disabled={loading || !engines.length} onChange={setEngineId} />
        )}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${uid}-fuel`} className="text-sm font-semibold">Carburant</label>
          <select id={`${uid}-fuel`} name="fuel" defaultValue={values?.fuel ?? ''} className={control}>
            <option value="">—</option>
            {FUELS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <TextField label="Immatriculation" name="registrationPlate" defaultValue={values?.registrationPlate ?? ''} autoCapitalize="characters" />
        <TextField label="Numéro de châssis (VIN)" name="vin" defaultValue={values?.vin ?? ''} maxLength={17} autoCapitalize="characters" hint="17 caractères, sur la carte grise." />
        <TextField label="Kilométrage" name="mileage" inputMode="numeric" defaultValue={values?.mileage?.toString() ?? ''} />
        <TextField label="Surnom" name="nickname" defaultValue={values?.nickname ?? ''} placeholder="La voiture de travail…" />
      </div>
      <SubmitButton size="sm" className="self-start">{values ? 'Enregistrer' : 'Ajouter le véhicule'}</SubmitButton>
    </ActionForm>
  );
}
