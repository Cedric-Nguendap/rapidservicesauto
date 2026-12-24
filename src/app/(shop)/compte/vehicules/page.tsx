import type { Metadata, Route } from 'next';
import { Car } from 'lucide-react';
import { CustomerVehicleForm } from '@/app/_shared/customer-vehicle-form';
import { listCustomerVehicles } from '@/modules/customers';
import { listMakes } from '@/modules/vehicles';
import { Button, ButtonLink } from '@/ui/button';
import { Card, Details, EmptyState } from '@/ui/display';
import { ActionButton, ActionForm } from '@/ui/form';
import { setVehicleAction } from '../../actions';
import { requireCustomer } from '../../context';
import { archiveMyVehicleAction, saveMyVehicleAction } from '../actions';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Mes véhicules', robots: { index: false } };
const FUEL_LABELS: Record<string, string> = { petrol: 'Essence', diesel: 'Diesel', hybrid: 'Hybride', electric: 'Électrique', lpg: 'GPL', other: 'Autre' };

export default async function MyVehiclesPage() {
  const { customer } = await requireCustomer('/compte/vehicules');
  const [vehicles, makes] = await Promise.all([listCustomerVehicles(customer.id), listMakes()]);
  const makeOptions = makes.map((m) => ({ value: m.id, label: m.name }));
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mes véhicules</h1>
      <p className="text-steel-700">Enregistrez vos véhicules pour trouver plus vite les pièces compatibles et préparer vos rendez-vous au garage.</p>
      {!vehicles.length && <EmptyState title="Aucun véhicule enregistré" icon={Car}>Ajoutez votre premier véhicule ci-dessous.</EmptyState>}
      <ul className="grid gap-4 xl:grid-cols-2">
        {vehicles.map((v) => (
          <li key={v.id}>
            <Card title={v.nickname ?? v.label}>
              <Details items={[
                ['Véhicule', v.nickname ? v.label : null], ['Immatriculation', v.registrationPlate && <span className="font-mono">{v.registrationPlate}</span>],
                ['VIN', v.vin && <span className="font-mono">{v.vin}</span>], ['Carburant', v.fuel && FUEL_LABELS[v.fuel]],
                ['Kilométrage', v.mileage !== null ? `${formatNumber(v.mileage)} km` : null],
              ]} />
              <div className="flex flex-wrap gap-2">
                {v.selection && (
                  <ActionForm action={setVehicleAction} success="none" className="contents">
                    {Object.entries({ makeId: v.selection.makeId, modelId: v.selection.modelId, year: v.selection.year?.toString() ?? '', engineId: v.selection.engineId ?? '', suite: '/boutique' })
                      .map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
                    <Button type="submit" variant="secondary" size="sm">Voir les pièces compatibles</Button>
                  </ActionForm>
                )}
                <ButtonLink href={`/compte/vehicules/${v.id}` as Route} variant="outline" size="sm">Carnet d’entretien</ButtonLink>
                <ActionButton action={archiveMyVehicleAction} fields={{ id: v.id }} confirm="Retirer ce véhicule de votre compte ?">Retirer</ActionButton>
              </div>
              <details className="border-t border-steel-100 pt-3">
                <summary className="cursor-pointer text-sm font-semibold text-blue-600">Modifier</summary>
                <div className="pt-4"><CustomerVehicleForm action={saveMyVehicleAction} makes={makeOptions} values={v} /></div>
              </details>
            </Card>
          </li>
        ))}
      </ul>
      <Card title="Ajouter un véhicule"><CustomerVehicleForm action={saveMyVehicleAction} makes={makeOptions} /></Card>
    </>
  );
}
