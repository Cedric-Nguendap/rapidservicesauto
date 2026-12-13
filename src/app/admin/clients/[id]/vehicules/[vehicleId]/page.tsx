import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isOpenMaintenance, MaintenanceCard } from '@/app/_shared/maintenance';
import { VehicleHistory } from '@/app/_shared/vehicle-history';
import { requireStaff } from '@/modules/identity/session';
import { listMaintenance, vehicleHistory } from '@/modules/interventions';
import { can } from '@/platform/rbac';
import { Breadcrumbs, PageHeader } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { closeMaintenanceAction } from '../../../../interventions/maintenance-actions';
import { PlanMaintenanceForm } from '../../../../interventions/maintenance-form';

export const metadata: Metadata = { title: 'Historique du véhicule' };

const UUID = /^[0-9a-f-]{36}$/i;

/** Historique d'entretien d'un véhicule client : échéances à venir, passages à l'atelier, travaux, pièces, factures. */
export default async function VehicleHistoryPage({ params }: { params: Promise<{ id: string; vehicleId: string }> }) {
  const actor = await requireStaff('customers.read', 'interventions.manage');
  const { id, vehicleId } = await params;
  const history = UUID.test(vehicleId) ? await vehicleHistory(vehicleId, { actor }) : null;
  if (!history || history.vehicle.customerId !== id) notFound();
  const { vehicle } = history;
  const planner = can(actor, 'interventions.manage') || can(actor, 'customers.manage');
  const maintenance = await listMaintenance(vehicleId);
  return (
    <>
      <Breadcrumbs items={[{ label: 'Clients', href: '/admin/clients' }, { label: 'Fiche client', href: `/admin/clients/${id}` }, { label: 'Historique' }]} />
      <PageHeader title={vehicle.nickname ?? vehicle.label} subtitle={[vehicle.nickname ? vehicle.label : null, vehicle.registrationPlate, vehicle.vin && `VIN ${vehicle.vin}`].filter(Boolean).join(' · ')} />
      <MaintenanceCard rows={maintenance} staff
        actions={(r) => planner && isOpenMaintenance(r) && (
          <>
            <ActionButton action={closeMaintenanceAction} fields={{ id: r.id, status: 'done' }} variant="outline">Réalisé</ActionButton>
            <ActionButton action={closeMaintenanceAction} fields={{ id: r.id, status: 'cancelled' }} variant="link" confirm="Annuler cette échéance ?">Annuler</ActionButton>
          </>
        )}
        footer={planner && (
          <details className="border-t border-steel-100 pt-3">
            <summary className="cursor-pointer font-semibold text-blue-600">Planifier un entretien</summary>
            <div className="pt-3"><PlanMaintenanceForm vehicleId={vehicleId} /></div>
          </details>
        )} />
      <VehicleHistory history={history} staff />
    </>
  );
}
