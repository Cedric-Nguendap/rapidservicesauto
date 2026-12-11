import type { Metadata } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { listStock, type StockFilter } from '@/modules/inventory';
import { buttonClass } from '@/ui/button';
import { DataTable, PageHeader, Pagination, TabLinks } from '@/ui/display';
import { STOCK_TABS } from './tabs';
import { stockState } from './stock-state';

export const metadata: Metadata = { title: 'Stock' };

export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; filtre?: string; page?: string }> }) {
  const actor = await requireStaff('stock.read');
  const params = await searchParams;
  const filter = (['low', 'out'].includes(params.filtre ?? '') ? params.filtre : 'all') as StockFilter;
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, total, pageCount } = await listStock(actor, { q: params.q, filter, page });
  return (
    <>
      <PageHeader title="Stock" subtitle={`${total} article(s) suivi(s) en stock`} />
      <TabLinks items={STOCK_TABS} current={filter === 'all' ? '/admin/stock' : `/admin/stock?filtre=${filter}`} />
      <form className="flex gap-2">
        {filter !== 'all' && <input type="hidden" name="filtre" value={filter} />}
        <input name="q" type="search" defaultValue={params.q} placeholder="Nom, SKU ou code-barres" aria-label="Rechercher" className="min-h-11 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.variantId} empty="Aucun article" columns={[
        { header: 'Article', primary: true, cell: (r) => <Link href={`/admin/stock/${r.variantId}`} className="flex flex-col"><span>{r.name}{r.label && ` · ${r.label}`}</span><span className="font-mono text-xs text-steel-500">{r.sku}</span></Link> },
        { header: 'Physique', align: 'right', cell: (r) => r.onHand },
        { header: 'Réservé', align: 'right', cell: (r) => r.reserved },
        { header: 'Disponible', align: 'right', cell: (r) => <strong>{r.available}</strong> },
        { header: 'Seuil', align: 'right', cell: (r) => r.threshold ?? '—' },
        { header: 'État', cell: (r) => stockState(r.available, r.threshold) },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => `/admin/stock?${new URLSearchParams({ ...(params.q ? { q: params.q } : {}), ...(filter !== 'all' ? { filtre: filter } : {}), page: String(p) })}`} />
    </>
  );
}
