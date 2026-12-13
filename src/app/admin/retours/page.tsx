import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { listReturns, RETURN_STATUS_LABELS, RETURN_VIEWS, type ReturnView } from '@/modules/sales';
import { RETURN_TONES } from '@/app/_shared/returns';
import { buttonClass } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader, Pill, TabLinks } from '@/ui/display';

export const metadata: Metadata = { title: 'Retours' };

const isView = (v: string | undefined): v is ReturnView => !!v && v in RETURN_VIEWS;

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ vue?: string; q?: string }> }) {
  const actor = await requireStaff('orders.read');
  const params = await searchParams;
  const view: ReturnView = isView(params.vue) ? params.vue : 'a_traiter';
  const rows = await listReturns(actor, { view, q: params.q });
  const href = (vue: string) => `/admin/retours?${new URLSearchParams({ vue, ...(params.q ? { q: params.q } : {}) })}`;
  return (
    <>
      <PageHeader title="Retours" subtitle="Demandes de retour des commandes remises" />
      <TabLinks items={Object.entries(RETURN_VIEWS).map(([key, label]) => ({ href: href(key), label }))} current={href(view)} />
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="vue" value={view} />
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro de retour ou de commande, client" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty={view === 'a_traiter' ? 'Aucun retour à traiter.' : 'Aucun retour.'} columns={[
        { header: 'Retour', primary: true, cell: (r) => (
          <Link href={`/admin/retours/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-mono text-sm font-semibold underline">{r.number}</span>
            <span className="text-xs text-steel-500">{formatDateTime(r.createdAt)}</span>
          </Link>
        ) },
        { header: 'Commande', cell: (r) => <Link href={`/admin/commandes/${r.orderId}` as Route} className="font-mono">{r.orderNumber}</Link> },
        { header: 'Client', cell: (r) => r.customerName },
        { header: 'Motif', cell: (r) => <span className="line-clamp-2">{r.reason}</span> },
        { header: 'Statut', cell: (r) => <Pill tone={RETURN_TONES[r.status]}>{RETURN_STATUS_LABELS[r.status]}</Pill> },
      ]} />
    </>
  );
}
