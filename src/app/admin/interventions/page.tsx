import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { requireStaff } from '@/modules/identity/session';
import { INTERVENTION_VIEWS, listInterventions, PHASES, type InterventionView } from '@/modules/interventions';
import { PHASE_TONES } from '@/app/_shared/interventions';
import { ButtonLink, buttonClass } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader, Pagination, Pill, TabLinks } from '@/ui/display';

export const metadata: Metadata = { title: 'Interventions' };

const isView = (v: string | undefined): v is InterventionView => !!v && v in INTERVENTION_VIEWS;

export default async function InterventionsPage({ searchParams }: { searchParams: Promise<{ vue?: string; q?: string; page?: string }> }) {
  const actor = await requireStaff('interventions.manage');
  const params = await searchParams;
  const view: InterventionView = isView(params.vue) ? params.vue : 'en_cours';
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, total, pageCount } = await listInterventions(actor, { view, q: params.q, page });
  const query = (changes: Record<string, string | undefined>) => {
    const merged = { vue: view, q: params.q, ...changes };
    return `/admin/interventions?${new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1]))}`;
  };
  return (
    <>
      <PageHeader title="Interventions" subtitle={`${total} intervention(s)`}>
        <ButtonLink href="/admin/interventions/nouvelle" size="sm">Réceptionner un véhicule</ButtonLink>
      </PageHeader>
      <TabLinks items={Object.entries(INTERVENTION_VIEWS).map(([key, label]) => ({ href: query({ vue: key, page: undefined }), label }))} current={query({ page: undefined })} />
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="vue" value={view} />
        <input name="q" type="search" defaultValue={params.q} placeholder="Numéro, client, véhicule" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty={view === 'en_cours' ? 'Aucun véhicule au garage.' : 'Aucune intervention.'} columns={[
        { header: 'Intervention', primary: true, cell: (r) => (
          <Link href={`/admin/interventions/${r.id}` as Route} className="flex flex-col no-underline">
            <span className="font-semibold">{r.vehicleText ?? r.number}</span>
            <span className="font-mono text-xs text-steel-500">{r.number}</span>
          </Link>
        ) },
        { header: 'Client', cell: (r) => r.contactName },
        { header: 'Problème', cell: (r) => <span className="line-clamp-2">{r.reportedProblem}</span> },
        { header: 'Responsable', cell: (r) => r.lead ?? <span className="text-steel-500">À affecter</span> },
        { header: 'Reçu le', cell: (r) => formatDateTime(r.checkedInAt) },
        { header: 'Fin estimée', cell: (r) => formatDateTime(r.estimatedCompletionAt) },
        { header: 'Étape', cell: (r) => <Pill tone={PHASE_TONES[r.phase]}>{PHASES[r.phase]}</Pill> },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => query({ page: String(p) })} />
    </>
  );
}
