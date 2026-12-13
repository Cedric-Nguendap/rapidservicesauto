import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MaintenanceCard } from '@/app/_shared/maintenance';
import { VehicleHistory } from '@/app/_shared/vehicle-history';
import { listMaintenance, vehicleHistory } from '@/modules/interventions';
import { requireCustomer } from '../../../context';

export const metadata: Metadata = { title: 'Carnet d’entretien', robots: { index: false } };

/** Carnet d'entretien d'un véhicule du client : ses passages à l'atelier. */
export default async function MyVehicleHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { customer } = await requireCustomer(`/compte/vehicules/${id}`);
  const history = /^[0-9a-f-]{36}$/i.test(id) ? await vehicleHistory(id, { customerId: customer.id }) : null;
  if (!history) notFound();
  const { vehicle } = history;
  return (
    <>
      <p className="text-sm"><Link href="/compte/vehicules">← Mes véhicules</Link></p>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Carnet d’entretien</h1>
      <p className="text-steel-700">{[vehicle.nickname, vehicle.label, vehicle.registrationPlate].filter(Boolean).join(' · ')}</p>
      <MaintenanceCard rows={await listMaintenance(id, { open: true })} staff={false} />
      <VehicleHistory history={history} staff={false} />
    </>
  );
}
