import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { VehicleHistory } from '@/app/_shared/vehicle-history';
import { requireStaff } from '@/modules/identity/session';
import { vehicleHistory } from '@/modules/interventions';
import { Breadcrumbs, PageHeader } from '@/ui/display';

export const metadata: Metadata = { title: 'Historique du véhicule' };

const UUID = /^[0-9a-f-]{36}$/i;

/** Historique d'entretien d'un véhicule client : passages à l'atelier, travaux, pièces, factures. */
export default async function VehicleHistoryPage({ params }: { params: Promise<{ id: string; vehicleId: string }> }) {
  const actor = await requireStaff('customers.read', 'interventions.manage');
  const { id, vehicleId } = await params;
  const history = UUID.test(vehicleId) ? await vehicleHistory(vehicleId, { actor }) : null;
  if (!history || history.vehicle.customerId !== id) notFound();
  const { vehicle } = history;
  return (
    <>
      <Breadcrumbs items={[{ label: 'Clients', href: '/admin/clients' }, { label: 'Fiche client', href: `/admin/clients/${id}` }, { label: 'Historique' }]} />
      <PageHeader title={vehicle.nickname ?? vehicle.label} subtitle={[vehicle.nickname ? vehicle.label : null, vehicle.registrationPlate, vehicle.vin && `VIN ${vehicle.vin}`].filter(Boolean).join(' · ')} />
      <VehicleHistory history={history} staff />
    </>
  );
}
