import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { redirect } from 'next/navigation';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { backupWarning } from '@/modules/backups';
import { debtSummary } from '@/modules/billing';
import { requireStaff } from '@/modules/identity/session';
import { PAYMENT_RECORD_STATUS_LABELS, PAYMENT_RECORD_STATUS_TONES } from '@/modules/payments';
import { getDashboard, isPeriod, PERIOD_SHORT, PERIODS, type Period } from '@/modules/reporting';
import { PAYMENT_METHOD_LABELS } from '@/modules/sales';
import { getEnv } from '@/platform/config/env';
import { cn } from '@/ui/cn';
import { Alert, Card, DataTable, fcfa, PageHeader, Pill } from '@/ui/display';
import { can } from '@/platform/rbac';
import { WeeklyBars } from './_components/weekly-bars';
import { homeFor } from './nav';

const BACKUP_TITLES = {
  disabled: 'Sauvegardes désactivées : aucune copie de la base n’est faite.',
  never: 'Aucune sauvegarde réussie pour l’instant.',
  late: 'Aucune sauvegarde réussie depuis plus de 36 heures.',
  failed: 'La dernière sauvegarde a échoué.',
  ok: '',
} as const;
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Tableau de bord' };

const today = () => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Libreville' }).format(new Date());

function Tile({ label, children, tone = 'white', className }: { label: string; children: React.ReactNode; tone?: 'white' | 'yellow'; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1 rounded-sm border p-5', tone === 'yellow' ? 'border-yellow-500 bg-yellow-50' : 'border-steel-200 bg-white', className)}>
      <span className="text-sm font-semibold text-steel-700">{label}</span>
      {children}
    </div>
  );
}

const Big = ({ children }: { children: React.ReactNode }) => <span className="font-display text-3xl leading-tight font-bold text-blue-900 tabular-nums">{children}</span>;

function Change({ value, period }: { value: number | null; period: Period }) {
  if (value === null) return <span className="text-sm text-steel-500">Pas de période précédente à comparer</span>;
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn('flex items-center gap-1 text-sm font-semibold', up ? 'text-success-700' : 'text-danger-700')}>
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />{up ? '+' : ''}{formatNumber(value)} % vs {PERIOD_SHORT[period]} préc.
    </span>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ periode?: string }> }) {
  const actor = await requireStaff();
  if (!can(actor, 'dashboard.read')) redirect(homeFor(actor) as Route);
  const requested = (await searchParams).periode;
  const period: Period = isPeriod(requested) ? requested : '30j';
  const d = await getDashboard(actor, period);
  const debts = can(actor, 'invoices.read') ? await debtSummary(actor) : null;
  const demo = getEnv().APP_ENV !== 'production';
  const s = d.statuses;
  // Sauvegardes : signalées à ceux qui les règlent (désactivées : seulement en production).
  const backup = await backupWarning(actor);
  const backupIssue = backup && (backup !== 'disabled' || !demo) ? backup : null;

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={
        <span className="flex flex-wrap items-center gap-2 first-letter:uppercase">
          {today()}{demo && <span className="rounded-sm bg-yellow-500 px-1.5 py-0.5 text-xs font-semibold text-blue-900 uppercase">Données fictives de démonstration</span>}
        </span>
      }>
        <nav aria-label="Période" className="flex rounded-sm border border-steel-200 bg-white p-1">
          {(Object.entries(PERIODS) as [Period, string][]).map(([key, label]) => (
            <Link key={key} href={`/admin?periode=${key}` as Route} aria-current={key === period ? 'page' : undefined}
              className={cn('flex min-h-9 items-center rounded-sm px-3 text-sm font-semibold no-underline', key === period ? 'bg-blue-900 text-white hover:text-white' : 'text-steel-900 hover:bg-steel-100')}>
              {label}
            </Link>
          ))}
        </nav>
      </PageHeader>

      {backupIssue && (
        <Alert tone={backupIssue === 'failed' ? 'danger' : 'warning'} title={BACKUP_TITLES[backupIssue]}>
          <Link href="/admin/parametres/sauvegardes">Voir Paramètres › Sauvegardes</Link>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {debts && debts.count > 0 && (
          <Tile label="Factures impayées" tone={debts.overdueCount > 0 ? 'yellow' : 'white'}>
            <Big>{fcfa(debts.total)}</Big>
            <span className="text-sm text-steel-700">
              {debts.count} facture(s){debts.overdueCount > 0 ? <> · <strong className="text-danger-700">{debts.overdueCount} en retard ({fcfa(debts.overdueTotal)})</strong></> : null} · <Link href={`/admin/factures?statut=${debts.overdueCount > 0 ? 'overdue' : 'unpaid'}` as Route}>voir</Link>
            </span>
          </Tile>
        )}
        {d.revenue && (
          <Tile label={`Encaissé · ${PERIOD_SHORT[period]}`}>
            <Big>{fcfa(d.revenue.amount)}</Big>
            <Change value={d.revenue.change} period={period} />
          </Tile>
        )}
        <Tile label={`Commandes · ${PERIOD_SHORT[period]}`}>
          <Big>{d.orders.count}</Big>
          <span className="text-sm text-steel-700">Panier moyen {d.orders.count ? fcfa(d.orders.average) : '—'}</span>
        </Tile>
        {s && (
          <Tile label="Commandes à traiter">
            <Big>{s.confirmedPaid + s.confirmedUnpaid}</Big>
            <span className="text-sm text-steel-700">{s.confirmedPaid} payée(s) à préparer · {s.ready} à retirer · <Link href="/admin/commandes">ouvrir</Link></span>
          </Tile>
        )}
        {d.pending && (
          <Tile label="Paiements en attente" tone={d.pending.count > 0 ? 'yellow' : 'white'}>
            <Big>{d.pending.count}</Big>
            <span className="text-sm text-steel-700">
              {d.pending.stale > 0 ? <>dont {d.pending.stale} sans réponse depuis plus de 15 min · </> : null}
              <Link href="/admin/paiements?statut=pending">vérifier</Link>
            </span>
          </Tile>
        )}
      </div>

      {d.weeks && d.byCategory && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <Card title="Encaissements · 12 semaines">
            <WeeklyBars weeks={d.weeks} title="Encaissements nets par semaine sur 12 semaines" />
            <p className="text-xs text-steel-500">Paiements reçus moins remboursements effectués. Les prestations du garage s’ajouteront avec le module atelier.</p>
          </Card>
          <Card title={`Ventes par famille · ${PERIOD_SHORT[period]}`}>
            {d.byCategory.rows.length === 0 ? <p className="text-sm text-steel-500">Aucune vente payée sur la période.</p> : (
              <ul className="flex flex-col gap-4">
                {d.byCategory.rows.map((c) => (
                  <li key={c.name} className="flex flex-col gap-1.5">
                    <span className="flex justify-between gap-3 text-sm"><span>{c.name}</span><span className="font-semibold tabular-nums" title={fcfa(c.amount)}>{formatNumber(c.share)} %</span></span>
                    <span className="h-2 overflow-hidden rounded-full bg-steel-100" aria-hidden="true">
                      <span className={cn('block h-full rounded-full', c.name === 'Autres' ? 'bg-steel-500' : 'bg-blue-600')} style={{ width: `${Math.max(1, c.share)}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {s && (
        <Card title="Commandes par statut" action={<Link href="/admin/commandes?vue=toutes" className="text-sm">Toutes les commandes</Link>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {([
              ['paiement', s.pendingPayment, 'En attente de paiement', 'bg-yellow-50 text-blue-900'],
              ['a_traiter', s.confirmedPaid, 'Payées, à préparer', 'bg-success-50 text-blue-900'],
              ['preparation', s.preparing, 'En préparation', 'bg-blue-50 text-blue-900'],
              ['retrait', s.ready, 'Prêtes au retrait', 'bg-blue-900 text-white'],
              ['livraison', s.shipped, 'En livraison', 'bg-steel-100 text-blue-900'],
              ['a_traiter', s.toCollect, 'À encaisser (comptoir, livraison)', 'bg-steel-100 text-blue-900'],
            ] as const).map(([tab, n, label, tone]) => (
              <Link key={label} href={`/admin/commandes?vue=${tab}` as Route} className={cn('flex min-h-24 flex-col justify-between rounded-sm p-4 no-underline hover:opacity-90', tone)}>
                <span className="font-display text-3xl font-bold tabular-nums">{n}</span>
                <span className="text-sm">{label}</span>
              </Link>
            ))}
          </div>
        </Card>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-2">
        {d.stock && (
          <Card title="Alertes stock" action={<Link href="/admin/stock?filtre=low" className="text-sm">Réapprovisionner</Link>}>
            <DataTable rows={d.stock.rows} rowKey={(r) => r.variantId} empty="Aucun article sous son seuil d’alerte." columns={[
              { header: 'Article', primary: true, cell: (r) => <span className="flex flex-col"><span className="font-semibold">{r.name}{r.label ? ` — ${r.label}` : ''}</span><span className="font-mono text-xs text-steel-500">{r.sku}</span></span> },
              { header: 'Dispo', align: 'right', cell: (r) => r.available },
              { header: 'Seuil', align: 'right', cell: (r) => r.threshold ?? '—' },
              { header: 'État', cell: (r) => (r.available <= 0 ? <Pill tone="danger">Rupture</Pill> : <Pill tone="warning">Sous le seuil</Pill>) },
            ]} />
            {d.stock.total > d.stock.rows.length && <p className="text-sm text-steel-500">Et {d.stock.total - d.stock.rows.length} autre(s).</p>}
          </Card>
        )}
        {d.latest && (
          <Card title="Derniers paiements" action={<Link href="/admin/paiements" className="text-sm">Transactions</Link>}>
            <DataTable rows={d.latest} rowKey={(r) => r.id} empty="Aucun paiement pour l’instant." columns={[
              { header: 'Commande', primary: true, cell: (r) => (r.orderId ? <Link href={`/admin/commandes/${r.orderId}` as Route} className="font-mono">{r.orderNumber}</Link> : <span className="font-mono">{r.reference}</span>) },
              { header: 'Moyen', cell: (r) => PAYMENT_METHOD_LABELS[r.method] },
              { header: 'Montant', align: 'right', cell: (r) => <span className="tabular-nums">{fcfa(r.amount)}</span> },
              { header: 'Statut', cell: (r) => <Pill tone={PAYMENT_RECORD_STATUS_TONES[r.status]}>{PAYMENT_RECORD_STATUS_LABELS[r.status]}</Pill> },
            ]} />
          </Card>
        )}
      </div>
    </>
  );
}
