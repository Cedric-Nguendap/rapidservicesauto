import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { requireStaff } from '@/modules/identity/session';
import {
  failureLabel, listPayments, listReconciliations, PAYMENT_RECORD_STATUS_LABELS, PAYMENT_RECORD_STATUS_TONES, RECONCILIATION_ISSUE_LABELS,
} from '@/modules/payments';
import { PAYMENT_METHOD_LABELS } from '@/modules/sales';
import { can } from '@/platform/rbac';
import { toLocalInput } from '@/platform/time';
import { buttonClass } from '@/ui/button';
import { Card, DataTable, fcfa, formatDateTime, PageHeader, Pagination, Pill } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { reconcileAction, resolveItemAction } from './actions';

export const metadata: Metadata = { title: 'Paiements' };

/** Période proposée par défaut : les deux derniers jours, à l'heure de Libreville. */
function defaultPeriod() {
  const now = Date.now();
  return { today: toLocalInput(new Date(now))!.slice(0, 10), twoDaysAgo: toLocalInput(new Date(now - 2 * 86_400_000))!.slice(0, 10) };
}

const select = 'min-h-11 rounded-sm border border-steel-300 bg-white px-3';

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ statut?: string; moyen?: string; q?: string; page?: string }> }) {
  const actor = await requireStaff('payments.read');
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const manage = can(actor, 'payments.manage');
  const [{ rows, total, pageCount }, reconciliation] = await Promise.all([
    listPayments(actor, { status: params.statut, method: params.moyen, q: params.q, page }),
    manage ? listReconciliations(actor) : Promise.resolve(null),
  ]);
  const { today, twoDaysAgo } = defaultPeriod();
  const query = (p: number) => `/admin/paiements?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([k, v]) => k !== 'page' && v)), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Paiements" subtitle={`${total} paiement(s)`} />
      {reconciliation && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <Card title={`Écarts à traiter (${reconciliation.open.length})`}>
            {reconciliation.open.length ? (
              <ul className="flex flex-col divide-y divide-steel-100">
                {reconciliation.open.map((i) => (
                  <li key={i.id} className="flex flex-col gap-2 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span><Pill tone="danger">{RECONCILIATION_ISSUE_LABELS[i.issue]}</Pill> <span className="font-mono">{i.reference}</span> · {fcfa(i.amount)}
                        {i.orderId && <> · <Link href={`/admin/commandes/${i.orderId}` as Route} className="font-mono">{i.orderNumber}</Link></>}</span>
                      <span className="text-steel-500">{formatDateTime(i.createdAt)}</span>
                    </div>
                    {i.detail && <p className="text-sm text-steel-700">{i.detail}</p>}
                    <ActionForm action={resolveItemAction} success="toast" className="flex-row items-end gap-2">
                      <input type="hidden" name="id" value={i.id} />
                      <TextField label="Traitement effectué" name="note" className="flex-1" required placeholder="Vérifié sur le portail PawaPay…" />
                      <SubmitButton variant="neutral" size="md">Traité</SubmitButton>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-steel-500">Aucun écart ouvert.</p>}
          </Card>
          <Card title="Rapprochement Mobile Money">
            <p className="text-sm text-steel-700">Compare nos paiements aux statuts PawaPay. Lancé automatiquement chaque nuit sur les deux derniers jours.</p>
            <ActionForm action={reconcileAction} success="toast">
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Du" name="from" type="date" defaultValue={twoDaysAgo} required />
                <TextField label="Au" name="to" type="date" defaultValue={today} required />
              </div>
              <SubmitButton variant="secondary" size="sm" className="self-start">Lancer le rapprochement</SubmitButton>
            </ActionForm>
            {reconciliation.runs.length > 0 && (
              <ul className="flex flex-col gap-1 border-t border-steel-100 pt-3 text-xs text-steel-700">
                {reconciliation.runs.slice(0, 5).map((r) => <li key={r.id}>{formatDateTime(r.createdAt)} : {r.checked} vérifié(s), {r.fixed} mis à jour, {r.issues} écart(s)</li>)}
              </ul>
            )}
          </Card>
        </div>
      )}
      <form className="flex flex-wrap gap-2">
        <input name="q" type="search" defaultValue={params.q} placeholder="Référence ou commande" aria-label="Rechercher" className="min-h-11 min-w-56 flex-1 rounded-sm border border-steel-300 px-3" />
        <select name="statut" defaultValue={params.statut ?? ''} aria-label="Statut" className={select}>
          <option value="">Tous les statuts</option>{Object.entries(PAYMENT_RECORD_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select name="moyen" defaultValue={params.moyen ?? ''} aria-label="Moyen" className={select}>
          <option value="">Tous les moyens</option>{Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="Aucun paiement" columns={[
        { header: 'Référence', primary: true, cell: (r) => <span className="font-mono font-semibold">{r.reference}</span> },
        { header: 'Commande', cell: (r) => (r.orderId ? <Link href={`/admin/commandes/${r.orderId}` as Route} className="font-mono">{r.orderNumber}</Link> : '—') },
        { header: 'Client', cell: (r) => r.customer ?? '—' },
        { header: 'Moyen', cell: (r) => <span className="flex flex-col"><span>{PAYMENT_METHOD_LABELS[r.method]}</span>{r.channel && <span className="text-xs text-steel-500">{r.channel}</span>}</span> },
        { header: 'Montant', align: 'right', cell: (r) => <span className="font-semibold tabular-nums">{fcfa(r.amount)}</span> },
        { header: 'Statut', cell: (r) => <span className="flex flex-col gap-1"><Pill tone={PAYMENT_RECORD_STATUS_TONES[r.status]}>{PAYMENT_RECORD_STATUS_LABELS[r.status]}</Pill>{r.status === 'failed' && <span className="text-xs text-danger-700">{failureLabel(r.failureCode)}</span>}</span> },
        { header: 'Date', cell: (r) => formatDateTime(r.completedAt ?? r.createdAt) },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={query} />
    </>
  );
}
