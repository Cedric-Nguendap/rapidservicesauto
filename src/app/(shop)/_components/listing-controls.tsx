'use client';

import Form from 'next/form';
import { useRouter } from 'next/navigation';
import type { Route } from 'next';
import { SwitchField } from '@/ui/form';
import { buttonClass } from '@/ui/button';
import { fcfa } from '@/ui/display';

export interface FacetCounts {
  availability: Record<string, number>;
  conditions: Record<string, number>;
  axles: Record<string, number>;
  brands: { slug: string; name: string; count: number }[];
  verified: number | null;
  priceRange: { min: number; max: number } | null;
}
export interface FilterValues { dispo: string[]; etat: string[]; marque: string[]; position: string[]; min: string; max: string; verifie: boolean }

const AVAILABILITY = [['en-stock', 'stock', 'En stock'], ['sur-commande', 'order', 'Sur commande'], ['rupture', 'out', 'Inclure les ruptures']] as const;
const CONDITIONS = [['neuf', 'new', 'Neuf'], ['occasion', 'used', 'Occasion'], ['reconditionne', 'refurbished', 'Reconditionné']] as const;
const AXLES = [['avant', 'front', 'Avant'], ['arriere', 'rear', 'Arrière']] as const;

const groupTitle = 'mb-3 text-xs font-bold tracking-wider text-steel-700 uppercase';
const chip = 'inline-flex min-h-11 cursor-pointer items-center rounded-sm border border-steel-300 bg-white px-3 text-sm font-semibold text-steel-900 has-checked:border-blue-600 has-checked:bg-blue-50 has-checked:text-blue-700 has-focus-visible:outline-3 has-focus-visible:outline-yellow-500 sm:min-h-10';

function Check({ name, value, label, count, checked }: { name: string; value: string; label: string; count?: number; checked: boolean }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm sm:min-h-9">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} className="size-5 flex-none accent-blue-600" />
      <span className="flex-1">{label}</span>
      {count !== undefined && <span className="text-xs text-steel-500 tabular-nums">{count}</span>}
    </label>
  );
}

/** Filtres en GET : chaque changement relance la recherche (le bouton reste utile sans JavaScript). */
export function ListingFilters({ path, hidden, values, counts, hasVehicle, clearHref }: {
  path: string; hidden: Record<string, string>; values: FilterValues; counts: FacetCounts; hasVehicle: boolean; clearHref: string;
}) {
  const brands = counts.brands;
  return (
    <Form action={path} className="flex flex-col rounded-sm border border-steel-200 bg-white"
      onChange={(e) => { if ((e.target as unknown as HTMLInputElement).type === 'checkbox') e.currentTarget.requestSubmit(); }}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="flex items-center justify-between border-b border-steel-200 px-4 py-3">
        <h2 className="font-display text-lg font-bold uppercase">Filtres</h2>
        <a href={clearHref} className="text-sm underline">Tout effacer</a>
      </div>
      {hasVehicle && (
        <div className="border-b border-steel-200 px-4 py-4">
          <SwitchField name="verifie" value="1" defaultChecked={values.verifie}
            label={`Compatibilité vérifiée uniquement${counts.verified !== null ? ` (${counts.verified})` : ''}`} />
        </div>
      )}
      <fieldset className="border-b border-steel-200 px-4 py-4">
        <legend className={groupTitle}>Disponibilité</legend>
        {AVAILABILITY.map(([value, key, label]) => (
          <Check key={value} name="dispo" value={value} label={label} count={counts.availability[key] ?? 0} checked={values.dispo.includes(value)} />
        ))}
      </fieldset>
      <fieldset className="border-b border-steel-200 px-4 py-4">
        <legend className={groupTitle}>Prix (FCFA)</legend>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs text-steel-500">Min
            <input name="min" inputMode="numeric" defaultValue={values.min} placeholder={counts.priceRange ? fcfa(BigInt(Math.floor(counts.priceRange.min))) : ''}
              className="min-h-11 rounded-sm border border-steel-300 px-3 text-base text-steel-900" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-steel-500">Max
            <input name="max" inputMode="numeric" defaultValue={values.max} placeholder={counts.priceRange ? fcfa(BigInt(Math.ceil(counts.priceRange.max))) : ''}
              className="min-h-11 rounded-sm border border-steel-300 px-3 text-base text-steel-900" />
          </label>
        </div>
        <button type="submit" className={buttonClass('neutral', 'sm', 'mt-3 w-full')}>Appliquer</button>
      </fieldset>
      <fieldset className="border-b border-steel-200 px-4 py-4">
        <legend className={groupTitle}>État</legend>
        <div className="flex flex-wrap gap-2">
          {CONDITIONS.filter(([value, key]) => counts.conditions[key] || values.etat.includes(value)).map(([value, , label]) => (
            <label key={value} className={chip}><input type="checkbox" name="etat" value={value} defaultChecked={values.etat.includes(value)} className="sr-only" />{label}</label>
          ))}
        </div>
      </fieldset>
      {brands.length > 0 && (
        <fieldset className="border-b border-steel-200 px-4 py-4">
          <legend className={groupTitle}>Marque de la pièce</legend>
          {brands.slice(0, 6).map((b) => <Check key={b.slug} name="marque" value={b.slug} label={b.name} count={b.count} checked={values.marque.includes(b.slug)} />)}
          {brands.length > 6 && (
            <details open={brands.slice(6).some((b) => values.marque.includes(b.slug))}>
              <summary className="cursor-pointer py-2 text-sm text-blue-600 underline">+ {brands.length - 6} autres marques</summary>
              {brands.slice(6).map((b) => <Check key={b.slug} name="marque" value={b.slug} label={b.name} count={b.count} checked={values.marque.includes(b.slug)} />)}
            </details>
          )}
        </fieldset>
      )}
      {(counts.axles.front || counts.axles.rear || values.position.length > 0) && (
        <fieldset className="px-4 py-4">
          <legend className={groupTitle}>Position</legend>
          <div className="flex flex-wrap gap-2">
            {AXLES.map(([value, , label]) => (
              <label key={value} className={chip}><input type="checkbox" name="position" value={value} defaultChecked={values.position.includes(value)} className="sr-only" />{label}</label>
            ))}
          </div>
        </fieldset>
      )}
      <noscript><div className="p-4"><button type="submit" className={buttonClass('secondary', 'sm', 'w-full')}>Filtrer</button></div></noscript>
    </Form>
  );
}

export function SortSelect({ value, options }: { value: string; options: { value: string; label: string; href: string }[] }) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-sm text-steel-700">
      Trier
      <select value={value} onChange={(e) => router.push(options.find((o) => o.value === e.target.value)!.href as Route)}
        className="min-h-11 rounded-sm border border-steel-300 bg-white px-3 text-sm font-semibold text-steel-900 sm:min-h-10">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
