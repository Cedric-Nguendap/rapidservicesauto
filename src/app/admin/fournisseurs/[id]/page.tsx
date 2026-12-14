import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { getSupplier, PO_STATUSES } from '@/modules/purchasing';
import { can } from '@/platform/rbac';
import { Breadcrumbs, Card, DataTable, fcfa, formatDate, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton } from '@/ui/form';
import { createPurchaseOrderAction, deleteSupplierAction, preferredSupplierAction } from '../actions';
import { PO_TONES, SupplierForm } from '../shared';

export const metadata: Metadata = { title: 'Fournisseur' };

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('purchasing.read', 'purchasing.manage');
  const { id } = await params;
  const supplier = /^[0-9a-f-]{36}$/i.test(id) ? await getSupplier(actor, id) : null;
  if (!supplier) notFound();
  const manage = can(actor, 'purchasing.manage');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Fournisseurs', href: '/admin/fournisseurs' }, { label: supplier.name }]} />
      <PageHeader title={supplier.name} subtitle={<span className="flex items-center gap-2"><span className="font-mono">{supplier.code}</span>{!supplier.isActive && <Pill>Inactif</Pill>}</span>}>
        {manage && supplier.isActive && (
          <ActionForm action={createPurchaseOrderAction} success="none">
            <input type="hidden" name="supplierId" value={supplier.id} />
            <SubmitButton size="sm" pendingLabel="Création…">Nouveau bon de commande</SubmitButton>
          </ActionForm>
        )}
        {manage && (
          <ActionButton action={deleteSupplierAction} fields={{ id: supplier.id }} variant="danger"
            confirm={`Supprimer « ${supplier.name} » ? S’il a déjà des bons de commande, il sera seulement désactivé (l’historique des achats est conservé).`}>
            Supprimer
          </ActionButton>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex flex-col gap-5">
          <Card title="Bons de commande">
            <DataTable rows={supplier.orders} rowKey={(r) => r.id} empty="Aucun bon de commande." columns={[
              { header: 'Bon', primary: true, cell: (r) => <Link href={`/admin/achats/${r.id}` as Route} className="font-mono">{r.number}</Link> },
              { header: 'Créé le', cell: (r) => formatDateTime(r.createdAt) },
              { header: 'Montant', cell: (r) => <span className="tabular-nums">{fcfa(r.totalAmount)}</span> },
              { header: 'Statut', cell: (r) => <Pill tone={PO_TONES[r.status]}>{PO_STATUSES[r.status]}</Pill> },
            ]} />
          </Card>
          <Card title={`Articles achetés (${supplier.items.length})`}>
            <DataTable rows={supplier.items} rowKey={(r) => r.variantId} empty="Les articles réceptionnés chez ce fournisseur apparaîtront ici." columns={[
              { header: 'Article', primary: true, cell: (r) => <span className="flex flex-col"><span>{r.name}</span><span className="font-mono text-xs text-steel-500">{r.sku}</span></span> },
              { header: 'Dernier prix d’achat', cell: (r) => <span className="tabular-nums">{r.lastUnitCost !== null ? fcfa(r.lastUnitCost) : '—'}</span> },
              { header: 'Dernière réception', cell: (r) => formatDate(r.lastReceivedAt) },
              { header: 'Habituel', cell: (r) => (r.isPreferred
                ? <Pill tone="info">Habituel</Pill>
                : manage ? <ActionButton action={preferredSupplierAction} fields={{ id: supplier.id, variantId: r.variantId }} className="min-h-11">Choisir</ActionButton> : '—') },
            ]} />
          </Card>
        </div>
        <Card title="Coordonnées"><SupplierForm values={supplier} readOnly={!manage} /></Card>
      </div>
    </>
  );
}
