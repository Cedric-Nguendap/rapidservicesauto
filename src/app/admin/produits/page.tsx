import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Package } from 'lucide-react';
import { listProducts, STATUSES, type PublicationStatus } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { buttonClass, ButtonLink } from '@/ui/button';
import { DataTable, fcfa, PageHeader, Pagination, Pill, type Tone } from '@/ui/display';

export const metadata: Metadata = { title: 'Produits' };
const TONE: Record<PublicationStatus, Tone> = { draft: 'warning', published: 'success', archived: 'neutral' };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; statut?: string; page?: string }> }) {
  const actor = await requireStaff('catalog.read');
  const params = await searchParams;
  const status = Object.keys(STATUSES).find((s) => s === params.statut) as PublicationStatus | undefined;
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, total, pageCount } = await listProducts(actor, { q: params.q, status, page });
  const href = (p: number) => `/admin/produits?${new URLSearchParams({ ...(params.q ? { q: params.q } : {}), ...(status ? { statut: status } : {}), page: String(p) })}`;
  return (
    <>
      <PageHeader title="Produits" subtitle={`${total} produit(s)`}>
        <ButtonLink href="/api/admin/produits/export?format=xlsx" variant="neutral" size="sm">Exporter</ButtonLink>
        {can(actor, 'catalog.manage') && <><ButtonLink href="/admin/produits/import" variant="outline" size="sm">Importer</ButtonLink><ButtonLink href="/admin/produits/nouveau" size="sm">Nouveau produit</ButtonLink></>}
      </PageHeader>
      <form className="flex flex-wrap gap-2">
        <input name="q" type="search" defaultValue={params.q} placeholder="Nom, SKU, code-barres, référence OEM" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <select name="statut" defaultValue={status ?? ''} aria-label="Statut" className="min-h-11 rounded-sm border border-steel-300 bg-white px-3">
          <option value="">Tous (hors archives)</option>{Object.entries(STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucun produit" columns={[
        { header: 'Produit', primary: true, cell: (r) => (
          <Link href={`/admin/produits/${r.id}`} className="flex items-center gap-3 no-underline">
            <span className="flex size-12 flex-none items-center justify-center overflow-hidden rounded-sm bg-steel-100">
              {r.imageUrl ? <Image src={r.imageUrl} alt="" width={48} height={48} className="size-12 object-cover" /> : <Package size={20} className="text-steel-500" />}
            </span>
            <span className="flex flex-col"><span className="font-semibold text-blue-900 underline">{r.name}</span><span className="font-mono text-xs text-steel-500">{r.sku}</span></span>
          </Link>
        ) },
        { header: 'Catégorie', cell: (r) => r.category },
        { header: 'Marque', cell: (r) => r.brand ?? '—' },
        { header: 'Prix', align: 'right', cell: (r) => (r.minPrice ? fcfa(r.minPrice) : '—') },
        { header: 'Dispo', align: 'right', cell: (r) => r.available },
        { header: 'Statut', cell: (r) => <Pill tone={TONE[r.status]}>{STATUSES[r.status]}</Pill> },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={href} />
    </>
  );
}
