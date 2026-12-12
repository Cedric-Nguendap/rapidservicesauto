import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { requireStaff } from '@/modules/identity/session';
import {
  FULFILLMENT_LABELS, listOrders, ORDER_STATUS_LABELS, ORDER_STATUS_TONES, ORDER_TABS, PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONES, type OrderTab,
} from '@/modules/sales';
import { buttonClass } from '@/ui/button';
import { DataTable, fcfa, formatDateTime, PageHeader, Pagination, Pill, TabLinks } from '@/ui/display';

export const metadata: Metadata = { title: 'Commandes' };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ vue?: string; q?: string; page?: string }> }) {
  const actor = await requireStaff('orders.read');
  const params = await searchParams;
  const tab = (params.vue && params.vue in ORDER_TABS ? params.vue : 'a_traiter') as OrderTab;
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, total, pageCount, tabCounts } = await listOrders(actor, { tab, q: params.q, page });
  const href = (v: string, p?: number) => `/admin/commandes?${new URLSearchParams({ vue: v, ...(params.q ? { q: params.q } : {}), ...(p && p > 1 ? { page: String(p) } : {}) })}`;
  return (
    <>
      <PageHeader title="Commandes" subtitle={`${total} commande(s) dans cette vue`} />
      <TabLinks current={href(tab)} items={Object.entries(ORDER_TABS).map(([k, t]) => ({ href: href(k), label: k === 'toutes' ? t.label : `${t.label} (${tabCounts[k as OrderTab]})` }))} />
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="vue" value={tab} />
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro, nom ou téléphone" aria-label="Rechercher une commande" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucune commande dans cette vue" columns={[
        { header: 'Commande', primary: true, cell: (r) => <Link href={`/admin/commandes/${r.id}` as Route} className="font-mono font-semibold">{r.number}</Link> },
        { header: 'Client', cell: (r) => <span className="flex flex-col"><span>{r.contactName}</span><span className="text-xs text-steel-500">{r.contactPhone}</span></span> },
        { header: 'Réception', cell: (r) => FULFILLMENT_LABELS[r.fulfillmentMethod] },
        { header: 'Articles', align: 'right', cell: (r) => r.items },
        { header: 'Total', align: 'right', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.grandTotal)}</span> },
        { header: 'Statut', cell: (r) => <span className="flex flex-wrap gap-1"><Pill tone={ORDER_STATUS_TONES[r.status]}>{ORDER_STATUS_LABELS[r.status]}</Pill><Pill tone={PAYMENT_STATUS_TONES[r.paymentStatus]}>{PAYMENT_STATUS_LABELS[r.paymentStatus]}</Pill></span> },
        { header: 'Passée le', cell: (r) => formatDateTime(r.placedAt) },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => href(tab, p)} />
    </>
  );
}
