import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { listPurchaseOrders, listSuppliers, PO_STATUSES, PO_VIEWS, type PoView } from '@/modules/purchasing';
import { can } from '@/platform/rbac';
import { buttonClass } from '@/ui/button';
import { DataTable, fcfa, formatDate, formatDateTime, PageHeader, Pagination, Pill, TabLinks } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton } from '@/ui/form';
import { createPurchaseOrderAction } from '../fournisseurs/actions';
import { PO_TONES, PURCHASING_TABS } from '../fournisseurs/shared';

export const metadata: Metadata = { title: 'Bons de commande' };

const isView = (v: string | undefined): v is PoView => !!v && v in PO_VIEWS;

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<{ vue?: string; q?: string; page?: string }> }) {
  const actor = await requireStaff('purchasing.read', 'purchasing.manage');
  const params = await searchParams;
  const view: PoView = isView(params.vue) ? params.vue : 'en_cours';
  const page = Math.max(1, Number(params.page) || 1);
  const manage = can(actor, 'purchasing.manage');
  const [{ rows, total, pageCount }, suppliers] = await Promise.all([
    listPurchaseOrders(actor, { view, q: params.q, page }),
    manage ? listSuppliers(actor) : Promise.resolve([]),
  ]);
  const query = (changes: Record<string, string | undefined>) => {
    const merged = { vue: view, q: params.q, ...changes };
    return `/admin/achats?${new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1]))}`;
  };
  return (
    <>
      <PageHeader title="Fournisseurs et achats" subtitle={`${total} bon${total > 1 ? 's' : ''} de commande`} />
      <TabLinks items={PURCHASING_TABS} current="/admin/achats" />
      {manage && suppliers.length > 0 && (
        <ActionForm action={createPurchaseOrderAction} success="none" className="flex flex-row flex-wrap items-end gap-3">
          <SelectField label="Nouveau bon de commande chez" name="supplierId" required placeholder="Choisir un fournisseur…"
            options={suppliers.map((s) => ({ value: s.id, label: `${s.name} (${s.code})` }))} />
          <SubmitButton pendingLabel="Création…">Créer le bon</SubmitButton>
        </ActionForm>
      )}
      <TabLinks items={Object.entries(PO_VIEWS).map(([key, label]) => ({ href: query({ vue: key, page: undefined }), label }))} current={query({ page: undefined })} />
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="vue" value={view} />
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro ou fournisseur" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty={view === 'en_cours' ? 'Aucun bon de commande en cours.' : 'Aucun bon de commande.'} columns={[
        { header: 'Bon', primary: true, cell: (r) => (
          <Link href={`/admin/achats/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-mono text-sm font-semibold underline">{r.number}</span>
            <span className="text-xs text-steel-500">{formatDateTime(r.createdAt)}</span>
          </Link>
        ) },
        { header: 'Fournisseur', cell: (r) => <Link href={`/admin/fournisseurs/${r.supplierId}` as Route}>{r.supplierName}</Link> },
        { header: 'Livraison prévue', cell: (r) => (r.expectedAt ? formatDate(new Date(`${r.expectedAt}T12:00:00`)) : '—') },
        { header: 'Montant', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.totalAmount)}</span> },
        { header: 'Statut', cell: (r) => <Pill tone={PO_TONES[r.status]}>{PO_STATUSES[r.status]}</Pill> },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => query({ page: String(p) })} />
    </>
  );
}
