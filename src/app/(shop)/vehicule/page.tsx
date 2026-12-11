import type { Metadata } from 'next';
import { Car } from 'lucide-react';
import { safeReturnTo } from '@/modules/identity/session';
import { ActionButton } from '@/ui/form';
import { Breadcrumbs } from '@/ui/display';
import { clearVehicleAction } from '../actions';
import { getSelectorData, getVehicle } from '../context';
import { first, type SearchParams } from '../_components/listing-params';
import { VehicleSelector } from '../_components/vehicle-selector';

export const metadata: Metadata = { title: 'Mon véhicule', robots: { index: false } };

export default async function VehiclePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const suite = safeReturnTo(first((await searchParams).suite), '/boutique');
  const vehicle = await getVehicle();
  const { makes, initial } = await getSelectorData(vehicle);
  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Mon véhicule' }]} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Mon véhicule</h1>
      <p className="text-steel-700">Indiquez votre véhicule : le catalogue n’affichera que les pièces compatibles, vérifiées ou à confirmer.</p>
      {vehicle && (
        <div className="chamfer flex flex-wrap items-center justify-between gap-3 bg-blue-900 px-5 py-4 text-white">
          <span className="flex items-center gap-3">
            <Car size={24} className="text-yellow-500" aria-hidden="true" />
            <span><span className="block text-xs tracking-wider text-blue-200 uppercase">Véhicule actuel</span><strong className="font-display text-xl">{vehicle.label}</strong></span>
          </span>
          <ActionButton action={clearVehicleAction} fields={{ suite }} variant="white">Oublier ce véhicule</ActionButton>
        </div>
      )}
      <div className="rounded-sm border border-steel-200 bg-white p-5 sm:p-7">
        <VehicleSelector makes={makes} initial={initial} suite={suite} submitLabel={vehicle ? 'Changer de véhicule' : 'Voir les pièces compatibles'} />
      </div>
      {!makes.length && <p className="text-steel-700">Le référentiel des véhicules n’est pas encore renseigné.</p>}
    </div>
  );
}
