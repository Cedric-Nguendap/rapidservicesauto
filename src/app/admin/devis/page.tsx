import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { formatValidUntil, listQuotes, QUOTE_STATUSES, QUOTE_VIEWS, type QuoteView } from '@/modules/quotes';
import { can } from '@/platform/rbac';
import { QUOTE_TONES } from '@/app/_shared/quotes';
import { ButtonLink, buttonClass } from '@/ui/button';
import { DataTable, fcfa, formatDateTime, PageHeader, Pagination, Pill, TabLinks } from '@/ui/display';

export const metadata: Metadata = { title: 'Devis' };

const isView = (v: string | undefined): v is QuoteView => !!v && v in QUOTE_VIEWS;

export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ vue?: string; q?: string; page?: string }> }) {
  const actor = await requireStaff('quotes.read');
  const params = await searchParams;
  const view: QuoteView = isView(params.vue) ? params.vue : 'ouverts';
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, total, pageCount } = await listQuotes(actor, { view, q: params.q, page });
  const query = (changes: Record<string, string | undefined>) => {
    const merged = { vue: view, q: params.q, ...changes };
    return `/admin/devis?${new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1]))}`;
  };
  return (
    <>
      <PageHeader title="Devis" subtitle={`${total} devis`}>
        {can(actor, 'quotes.manage') && <ButtonLink href="/admin/devis/nouveau" size="sm">Nouveau devis</ButtonLink>}
      </PageHeader>
      <TabLinks items={Object.entries(QUOTE_VIEWS).map(([key, label]) => ({ href: query({ vue: key, page: undefined }), label }))} current={query({ page: undefined })} />
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="vue" value={view} />
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro, client, téléphone, véhicule" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty={view === 'ouverts' ? 'Aucun devis en cours.' : 'Aucun devis.'} columns={[
        { header: 'Devis', primary: true, cell: (r) => (
          <Link href={`/admin/devis/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-mono text-sm font-semibold underline">{r.number}</span>
            <span className="text-xs text-steel-500">{formatDateTime(r.updatedAt)}{r.revisionNumber > 1 ? ` · v${r.revisionNumber}` : ''}</span>
          </Link>
        ) },
        { header: 'Client', cell: (r) => <span className="flex flex-col"><span>{r.contactName}</span><span className="text-xs text-steel-500">{r.contactPhone ?? ''}</span></span> },
        { header: 'Véhicule', cell: (r) => r.vehicleText ?? '—' },
        { header: 'Montant TTC', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.grandTotal)}</span> },
        { header: 'Validité', cell: (r) => formatValidUntil(r.validUntil) },
        { header: 'Statut', cell: (r) => <Pill tone={QUOTE_TONES[r.status]}>{QUOTE_STATUSES[r.status]}</Pill> },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => query({ page: String(p) })} />
    </>
  );
}
