import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { getStockItem, MOVEMENT_LABELS } from '@/modules/inventory';
import { uuidv7 } from '@/platform/ids';
import { can } from '@/platform/rbac';
import { Breadcrumbs, Card, DataTable, Details, formatDateTime, PageHeader } from '@/ui/display';
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import { adjustStockAction } from '../actions';
import { stockState } from '../stock-state';

export const metadata: Metadata = { title: 'Stock d’un article' };

export default async function StockItemPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('stock.read');
  const { id } = await params;
  const item = /^[0-9a-f-]{36}$/.test(id) ? await getStockItem(actor, id) : null;
  if (!item) notFound();
  return (
    <>
      <Breadcrumbs items={[{ label: 'Stock', href: '/admin/stock' }, { label: item.sku }]} />
      <PageHeader title={item.name} subtitle={<span className="font-mono">{item.sku}{item.label && ` · ${item.label}`}</span>}>
        {can(actor, 'catalog.read') && <Link href={`/admin/produits/${item.productId}`}>Fiche produit</Link>}
      </PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_2fr]">
        <div className="flex flex-col gap-5">
          <Card title="Quantités">
            <Details items={[['Stock physique', item.onHand], ['Réservé (commandes, atelier)', item.reserved], ['Disponible à la vente', <strong key="a">{item.available}</strong>], ['Seuil d’alerte', item.threshold ?? 'Non défini'], ['État', stockState(item.available, item.threshold)]]} />
          </Card>
          {can(actor, 'stock.manage') && (
            <Card title="Entrée ou sortie manuelle">
              <ActionForm action={adjustStockAction} success="toast" resetOnSuccess>
                <input type="hidden" name="variantId" value={item.variantId} />
                <input type="hidden" name="requestId" value={uuidv7()} />
                <SelectField label="Type" name="type" options={[{ value: 'adjustment', label: 'Ajustement (casse, perte, correction)' }, { value: 'initial', label: 'Stock initial' }, { value: 'supplier_return', label: 'Retour fournisseur' }]} />
                <fieldset className="flex gap-4"><legend className="sr-only">Sens</legend>
                  <CheckboxField type="radio" name="direction" value="in" label="Entrée" defaultChecked /><CheckboxField type="radio" name="direction" value="out" label="Sortie" />
                </fieldset>
                <TextField label="Quantité" name="quantity" inputMode="numeric" required />
                <TextField label="Coût unitaire (FCFA)" name="unitCost" inputMode="numeric" hint="Facultatif, sert à la valorisation." />
                <TextField label="Motif" name="reason" required />
                <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
        <Card title="Historique des mouvements">
          <DataTable rows={item.movements} rowKey={(m) => m.id.toString()} empty="Aucun mouvement" columns={[
            { header: 'Date', cell: (m) => formatDateTime(m.createdAt) },
            { header: 'Type', primary: true, cell: (m) => MOVEMENT_LABELS[m.type] },
            { header: 'Quantité', align: 'right', cell: (m) => <span className={m.quantity > 0 ? 'text-success-700' : 'text-danger-700'}>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</span> },
            { header: 'Après', align: 'right', cell: (m) => m.onHandAfter },
            { header: 'Référence', cell: (m) => <span className="font-mono text-xs">{m.reference ?? '—'}</span> },
            { header: 'Motif', cell: (m) => m.reason ?? '—' },
            { header: 'Par', cell: (m) => m.by ?? 'Système' },
          ]} />
        </Card>
      </div>
    </>
  );
}
