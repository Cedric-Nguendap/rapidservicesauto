import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { listStaffWithPermission } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { DELIVERY_STATUS_LABELS, DELIVERY_STATUS_TONES, listDeliveries, PAYMENT_STATUS_LABELS, type DeliveryStatus } from '@/modules/sales';
import { DataTable, fcfa, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionForm, SubmitButton } from '@/ui/form';
import { assignDriverAction } from '../commandes/actions';
import { DELIVERY_TABS } from './tabs';

export const metadata: Metadata = { title: 'Livraisons' };

const VIEWS: Record<string, { label: string; statuses: DeliveryStatus[] }> = {
  affecter: { label: 'À affecter', statuses: ['pending', 'failed'] },
  cours: { label: 'Affectées et en route', statuses: ['assigned', 'in_transit'] },
  livrees: { label: 'Livrées', statuses: ['delivered'] },
};

export default async function DeliveriesPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const actor = await requireStaff('deliveries.manage');
  const vue = (await searchParams).vue ?? 'affecter';
  const view = VIEWS[vue] ?? VIEWS.affecter!;
  const [rows, drivers] = await Promise.all([listDeliveries(actor, { statuses: view.statuses }), listStaffWithPermission('deliveries.assigned')]);
  const active = rows.filter((r) => !['completed', 'cancelled'].includes(r.orderStatus));
  return (
    <>
      <PageHeader title="Livraisons" subtitle="Affectez les commandes à livrer ; le livreur suit sa tournée depuis « Mes livraisons »." />
      <TabLinks items={DELIVERY_TABS} current="/admin/livraisons" />
      <nav aria-label="Vues" className="flex flex-wrap gap-2">
        {Object.entries(VIEWS).map(([k, v]) => (
          <Link key={k} href={`/admin/livraisons?vue=${k}` as Route} aria-current={k === vue ? 'page' : undefined}
            className="rounded-full border border-steel-300 px-3 py-1.5 text-sm font-semibold no-underline aria-[current=page]:border-blue-600 aria-[current=page]:bg-blue-50">{v.label}</Link>
        ))}
      </nav>
      {!drivers.length && <p className="rounded-sm bg-warning-50 p-3 text-sm text-warning-800">Aucun membre du personnel n’a le rôle « Livreur ». Ajoutez-le dans Personnel et rôles.</p>}
      <DataTable rows={vue === 'livrees' ? rows : active} rowKey={(r) => r.id} empty="Aucune livraison dans cette vue" columns={[
        { header: 'Commande', primary: true, cell: (r) => <span className="flex flex-col gap-0.5"><Link href={`/admin/commandes/${r.orderId}` as Route} className="font-mono font-semibold">{r.number}</Link><a href={`/api/documents/bon-de-livraison/${r.orderId}`} target="_blank" rel="noopener" className="text-xs">Bon de livraison (PDF)</a></span> },
        { header: 'Adresse', cell: (r) => <span className="text-sm">{r.address?.zoneName}<br /><span className="text-steel-500">{[r.address?.district, r.address?.landmark].filter(Boolean).join(' · ')}</span></span> },
        { header: 'À encaisser', align: 'right', cell: (r) => (r.amountDue > 0n ? fcfa(r.amountDue) : r.paymentStatus === 'unpaid' ? 'Crédit' : PAYMENT_STATUS_LABELS[r.paymentStatus]) },
        { header: 'Statut', cell: (r) => <span className="flex flex-col gap-1"><Pill tone={DELIVERY_STATUS_TONES[r.status]}>{DELIVERY_STATUS_LABELS[r.status]}</Pill>{r.failureReason && r.status === 'failed' && <span className="text-xs text-danger-700">{r.failureReason}</span>}</span> },
        { header: 'Livreur', cell: (r) => (['pending', 'assigned', 'failed'].includes(r.status) && drivers.length ? (
          <ActionForm action={assignDriverAction} success="toast" className="flex-row items-center gap-2">
            <input type="hidden" name="orderId" value={r.orderId} />
            <select name="driverUserId" defaultValue={r.driverUserId ?? ''} aria-label={`Livreur pour ${r.number}`} className="min-h-10 rounded-sm border border-steel-300 px-2 text-sm">
              <option value="">Aucun</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <SubmitButton variant="neutral" size="sm">OK</SubmitButton>
          </ActionForm>
        ) : r.driver ?? '—') },
      ]} />
    </>
  );
}
