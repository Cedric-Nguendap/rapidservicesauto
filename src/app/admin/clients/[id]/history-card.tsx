import type { Route } from 'next';
import Link from 'next/link';
import { PHASES } from '@/modules/interventions';
import { HISTORY_FILTERS, HISTORY_LIMIT, matchesFilter, type CustomerHistory, type HistoryFilter, type SettlementState } from '@/modules/reporting';
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/modules/sales';
import { PHASE_TONES } from '@/app/_shared/interventions';
import { Card, DataTable, fcfa, formatDate, Pill, TabLinks } from '@/ui/display';
import { cn } from '@/ui/cn';

export type HistorySection = 'interventions' | 'commandes' | 'factures';
export const isHistorySection = (v: unknown): v is HistorySection => v === 'interventions' || v === 'commandes' || v === 'factures';

/** Pastille de règlement : réglée, reste à payer (rouge si en retard), pas encore facturée, annulée. */
function Settlement({ state, due, overdue = false, money }: { state: SettlementState; due: bigint; overdue?: boolean; money: boolean }) {
  if (state === 'paid') return <Pill tone="success">Payée</Pill>;
  if (state === 'due') return <Pill tone={overdue ? 'danger' : 'warning'}>{money ? `Reste ${fcfa(due)}` : 'Non réglée'}</Pill>;
  if (state === 'open') return <Pill tone="info">Non facturée</Pill>;
  return <Pill>Annulée</Pill>;
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'danger' | 'success' }) {
  return (
    <div className="flex flex-col gap-1 rounded-sm border border-steel-200 bg-steel-50 px-4 py-3">
      <dt className="text-xs font-semibold tracking-wider text-steel-500 uppercase">{label}</dt>
      <dd className={cn('font-display text-xl font-bold tabular-nums whitespace-nowrap', tone === 'danger' && 'text-danger-700', tone === 'success' && 'text-success-700')}>{value}</dd>
    </div>
  );
}

/**
 * Historique du client : synthèse (facturé, payé, reste dû, visites) puis interventions, commandes et factures,
 * filtrables en « Payées » et « Non payées ». Les onglets et filtres sont des liens (état dans l'URL).
 */
export function HistoryCard({ customerId, history, section, filter, links }: {
  customerId: string; history: CustomerHistory; section: HistorySection; filter: HistoryFilter;
  links: { interventions: boolean; orders: boolean };
}) {
  const { summary, money } = history;
  const sections = ([
    history.interventions && { key: 'interventions', label: `Interventions (${history.interventions.length})` },
    history.orders && { key: 'commandes', label: `Commandes (${history.orders.length})` },
    history.invoices && { key: 'factures', label: `Factures (${history.invoices.length})` },
  ] as const).filter((s): s is { key: HistorySection; label: string } => !!s);
  if (!sections.length) return null;
  const current = sections.some((s) => s.key === section) ? section : sections[0]!.key;
  const href = (s: HistorySection, f: HistoryFilter) => `/admin/clients/${customerId}?${new URLSearchParams({ historique: s, ...(f !== 'tout' ? { paiement: f } : {}) })}#historique`;
  const keep = <T extends { state: SettlementState }>(rows: T[]) => rows.filter((r) => matchesFilter(r.state, filter));
  const empty = filter === 'tout' ? 'Rien pour le moment' : filter === 'payees' ? 'Aucune prestation payée' : 'Rien à régler';

  return (
    <div id="historique" className="scroll-mt-24">
      <Card title="Historique">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-5">
          {money && <Tile label="Facturé" value={fcfa(summary.invoiced)} />}
          {money && <Tile label="Payé" value={fcfa(summary.paid)} tone="success" />}
          {money && <Tile label="Reste dû" value={fcfa(summary.due)} tone={summary.due > 0n ? 'danger' : undefined} />}
          <Tile label="Visites atelier" value={String(summary.visits)} />
          <Tile label="Commandes" value={String(summary.orders)} />
        </dl>
        {summary.lastVisit && <p className="text-sm text-steel-700">Dernière visite le {formatDate(summary.lastVisit)}{money && summary.overdue > 0n && <> · <strong className="text-danger-700">{fcfa(summary.overdue)} en retard</strong></>}</p>}

        <TabLinks items={sections.map((s) => ({ href: href(s.key, filter), label: s.label }))} current={href(current, filter)} />
        <nav aria-label="Filtrer par règlement" className="flex flex-wrap gap-2">
          {(Object.keys(HISTORY_FILTERS) as HistoryFilter[]).map((f) => (
            <Link key={f} href={href(current, f) as Route} aria-current={f === filter ? 'true' : undefined}
              className={cn('rounded-full border px-3 py-1 text-sm font-semibold no-underline', f === filter ? 'border-blue-600 bg-blue-600 text-white' : 'border-steel-300 text-steel-700 hover:border-blue-600 hover:text-blue-600')}>
              {HISTORY_FILTERS[f]}
            </Link>
          ))}
        </nav>

        {current === 'interventions' && history.interventions && (
          <DataTable rows={keep(history.interventions)} rowKey={(r) => r.id} empty={empty} columns={[
            { header: 'Intervention', primary: true, cell: (r) => links.interventions ? <Link href={`/admin/interventions/${r.id}` as Route} className="font-mono">{r.number}</Link> : <span className="font-mono">{r.number}</span> },
            { header: 'Date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.checkedInAt)}</span> },
            { header: 'Véhicule', cell: (r) => r.vehicle ?? '—' },
            { header: 'Étape', cell: (r) => <Pill tone={PHASE_TONES[r.phase]}>{PHASES[r.phase]}</Pill> },
            ...(money ? [{ header: 'Montant', align: 'right' as const, cell: (r: (typeof history.interventions)[number]) => (r.invoice ? fcfa(r.invoice.total) : '—') }] : []),
            { header: 'Règlement', cell: (r) => <Settlement state={r.state} due={r.invoice?.due ?? 0n} money={money} /> },
          ]} />
        )}
        {current === 'commandes' && history.orders && (
          <DataTable rows={keep(history.orders)} rowKey={(r) => r.id} empty={empty} columns={[
            { header: 'Commande', primary: true, cell: (r) => links.orders ? <Link href={`/admin/commandes/${r.id}` as Route} className="font-mono">{r.number}</Link> : <span className="font-mono">{r.number}</span> },
            { header: 'Date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.placedAt)}</span> },
            { header: 'Statut', cell: (r) => <Pill tone={ORDER_STATUS_TONES[r.status]}>{ORDER_STATUS_LABELS[r.status]}</Pill> },
            ...(money ? [{ header: 'Montant', align: 'right' as const, cell: (r: (typeof history.orders)[number]) => fcfa(r.total) }] : []),
            { header: 'Règlement', cell: (r) => <Settlement state={r.state} due={r.due} money={money} /> },
          ]} />
        )}
        {current === 'factures' && history.invoices && (
          <DataTable rows={keep(history.invoices)} rowKey={(r) => r.id} empty={empty} columns={[
            { header: 'Facture', primary: true, cell: (r) => <a href={`/api/documents/facture/${r.id}`} target="_blank" rel="noopener" className="font-mono whitespace-nowrap">{r.number}</a> },
            { header: 'Date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.issuedAt)}</span> },
            { header: 'Origine', cell: (r) => r.interventionId ? (links.interventions ? <Link href={`/admin/interventions/${r.interventionId}` as Route}>Atelier</Link> : 'Atelier')
              : r.orderId ? (links.orders ? <Link href={`/admin/commandes/${r.orderId}` as Route}>Commande</Link> : 'Commande') : '—' },
            { header: 'Montant', align: 'right', cell: (r) => fcfa(r.total) },
            { header: 'Payé', align: 'right', cell: (r) => fcfa(r.paid) },
            { header: 'Règlement', cell: (r) => <span className="flex flex-col gap-0.5"><Settlement state={r.state} due={r.due} overdue={r.overdue} money />{r.dueDate && r.due > 0n && <span className="text-xs text-steel-500">échéance {formatDate(new Date(`${r.dueDate}T12:00:00Z`))}</span>}</span> },
          ]} />
        )}
        {sections.some((s) => (s.key === 'interventions' ? history.interventions : s.key === 'commandes' ? history.orders : history.invoices)?.length === HISTORY_LIMIT) && (
          <p className="text-xs text-steel-500">Seules les {HISTORY_LIMIT} plus récentes sont listées ; la synthèse couvre tout l’historique.</p>
        )}
      </Card>
    </div>
  );
}
