import type { Metadata } from 'next';
import { Download } from 'lucide-react';
import { requireStaff } from '@/modules/identity/session';
import { getFinanceSummary, REPORTS } from '@/modules/reporting';
import { can } from '@/platform/rbac';
import { parseLocalDateTime, toLocalInput } from '@/platform/time';
import { buttonClass } from '@/ui/button';
import { Alert, Card, DataTable, fcfa, PageHeader } from '@/ui/display';

export const metadata: Metadata = { title: 'Rapports et exports' };

const DAY = 86_400_000;
const isoDay = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

/** Période par défaut : le mois en cours, à l'heure de Libreville. */
function defaultRange() {
  const today = toLocalInput(new Date())!.slice(0, 10);
  return { du: `${today.slice(0, 8)}01`, au: today };
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ du?: string; au?: string }> }) {
  const actor = await requireStaff('reports.finance');
  const params = await searchParams;
  const fallback = defaultRange();
  const du = isoDay(params.du) ?? fallback.du;
  const au = isoDay(params.au) ?? fallback.au;
  const from = parseLocalDateTime(`${du}T00:00`)!;
  const to = new Date(parseLocalDateTime(`${au}T00:00`)!.getTime() + DAY);
  const summary = await getFinanceSummary(actor, { from, to }).catch((error: Error) => error);
  const query = `du=${du}&au=${au}`;
  const reports = Object.entries(REPORTS).filter(([code]) => code !== 'factures' || can(actor, 'invoices.read'));

  return (
    <>
      <PageHeader title="Rapports et exports" subtitle="Encaissements, ventes et documents sur la période choisie (dates incluses)" />
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-sm font-semibold text-steel-700">Du<input name="du" type="date" defaultValue={du} className="min-h-11 rounded-sm border border-steel-300 px-3 text-base font-normal" /></label>
        <label className="flex flex-col text-sm font-semibold text-steel-700">Au<input name="au" type="date" defaultValue={au} className="min-h-11 rounded-sm border border-steel-300 px-3 text-base font-normal" /></label>
        <button className={buttonClass('neutral')}>Afficher</button>
      </form>

      {summary instanceof Error ? <Alert tone="warning" title="Période invalide">{summary.message}</Alert> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {([
              ['Encaissé', fcfa(summary.collected), `${summary.byMethod.reduce((n, m) => n + m.count, 0)} paiement(s)`],
              ['Remboursé', fcfa(summary.refunded.amount), `${summary.refunded.count} remboursement(s)`],
              ['Net encaissé', fcfa(summary.net), 'Encaissé moins remboursé'],
              ['Commandes passées', String(summary.orders.count), `${fcfa(summary.orders.amount)} · ${summary.orders.cancelled} annulée(s)`],
            ] as const).map(([label, value, hint]) => (
              <div key={label} className="flex flex-col gap-1 rounded-sm border border-steel-200 bg-white p-5">
                <span className="text-sm font-semibold text-steel-700">{label}</span>
                <span className="font-display text-3xl font-bold text-blue-900 tabular-nums">{value}</span>
                <span className="text-sm text-steel-500">{hint}</span>
              </div>
            ))}
          </div>
          <div className="grid items-start gap-5 xl:grid-cols-2">
            <Card title="Encaissements par moyen">
              <DataTable rows={summary.byMethod} rowKey={(m) => m.method} empty="Aucun encaissement sur la période." columns={[
                { header: 'Moyen', primary: true, cell: (m) => m.label },
                { header: 'Paiements', align: 'right', cell: (m) => m.count },
                { header: 'Montant', align: 'right', cell: (m) => <span className="font-semibold tabular-nums">{fcfa(m.amount)}</span> },
              ]} />
            </Card>
            <Card title="Ventes payées par nature">
              <DataTable rows={[{ k: 'Pièces et accessoires (remises déduites)', v: summary.nature.parts }, { k: 'Frais de livraison', v: summary.nature.shipping }]} rowKey={(r) => r.k} columns={[
                { header: 'Nature', primary: true, cell: (r) => r.k },
                { header: 'Montant TTC', align: 'right', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.v)}</span> },
              ]} />
              <p className="text-xs text-steel-500">Les prestations du garage apparaîtront ici avec le module atelier.</p>
            </Card>
          </div>
        </>
      )}

      <Card title="Exports">
        <ul className="flex flex-col divide-y divide-steel-100">
          {reports.map(([code, r]) => (
            <li key={code} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex flex-col"><span className="font-semibold">{r.label}</span><span className="text-sm text-steel-700">{r.description}</span></span>
              <span className="flex gap-2">
                <a href={`/api/admin/rapports/${code}?${query}&format=xlsx`} className={buttonClass('outline', 'sm')}><Download size={16} aria-hidden="true" />Excel</a>
                <a href={`/api/admin/rapports/${code}?${query}&format=csv`} className={buttonClass('outline', 'sm')}>CSV</a>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-steel-500">Montants en FCFA, dates à l’heure de Libreville. 366 jours maximum par export.</p>
      </Card>
    </>
  );
}
