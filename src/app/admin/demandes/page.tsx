import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { Camera } from 'lucide-react';
import { requireStaff } from '@/modules/identity/session';
import { listRequests, REQUEST_STATUSES, REQUEST_TYPES, type RequestStatus, type RequestType } from '@/modules/requests';
import { buttonClass } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader, Pagination, Pill, TabLinks } from '@/ui/display';
import { STATUS_TONE } from './labels';

export const metadata: Metadata = { title: 'Demandes clients' };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ statut?: string; type?: string; q?: string; page?: string }> }) {
  const actor = await requireStaff('requests.manage');
  const params = await searchParams;
  const status = params.statut === 'toutes' ? undefined : ((Object.keys(REQUEST_STATUSES).find((s) => s === params.statut) as RequestStatus | undefined) ?? 'open');
  const type = Object.keys(REQUEST_TYPES).find((t) => t === params.type) as RequestType | undefined;
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, total, pageCount } = await listRequests(actor, { status, type, q: params.q, page });
  const query = (changes: Record<string, string | undefined>) => {
    const merged = { statut: params.statut, type: params.type, q: params.q, ...changes };
    return `/admin/demandes?${new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1]))}`;
  };
  const tabs = [
    { href: query({ statut: undefined, page: undefined }), label: 'À traiter' },
    ...(Object.entries(REQUEST_STATUSES) as [RequestStatus, string][]).map(([k, v]) => ({ href: query({ statut: k, page: undefined }), label: v })),
    { href: query({ statut: 'toutes', page: undefined }), label: 'Toutes' },
  ];
  return (
    <>
      <PageHeader title="Demandes clients" subtitle={`${total} demande(s)`} />
      <TabLinks items={tabs} current={query({ page: undefined })} />
      <form className="flex flex-wrap gap-2">
        {params.statut && <input type="hidden" name="statut" value={params.statut} />}
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro, nom, téléphone, référence" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <select name="type" defaultValue={type ?? ''} aria-label="Type" className="min-h-11 rounded-sm border border-steel-300 bg-white px-3">
          <option value="">Tous les types</option>{Object.entries(REQUEST_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucune demande" columns={[
        { header: 'Demande', primary: true, cell: (r) => (
          <Link href={`/admin/demandes/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-mono text-sm font-semibold underline">{r.number}</span><span className="text-xs text-steel-500">{formatDateTime(r.createdAt)}</span>
          </Link>
        ) },
        { header: 'Type', cell: (r) => <span className="inline-flex items-center gap-1.5">{REQUEST_TYPES[r.type]}{r.photos > 0 && <Camera size={14} aria-label={`${r.photos} photo(s)`} />}</span> },
        { header: 'Client', cell: (r) => <span className="flex flex-col"><span>{r.name}</span><span className="text-xs text-steel-500">{r.phone ?? ''}</span></span> },
        { header: 'Objet', cell: (r) => r.subject ?? r.reference ?? '—' },
        { header: 'Suivi par', cell: (r) => r.assignee ?? '—' },
        { header: 'Statut', cell: (r) => <Pill tone={STATUS_TONE[r.status]}>{REQUEST_STATUSES[r.status]}</Pill> },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => query({ page: String(p) })} />
    </>
  );
}
