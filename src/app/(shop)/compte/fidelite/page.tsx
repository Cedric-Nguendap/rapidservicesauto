import type { Metadata } from 'next';
import { Award, Ticket } from 'lucide-react';
import { LOYALTY_TYPE_LABELS, loyaltySummary } from '@/modules/engagement';
import { ButtonLink } from '@/ui/button';
import { Card, EmptyState, fcfa, formatDate, formatDateTime } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { requireCustomer } from '../../context';
import { redeemPointsAction } from '../actions';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Ma fidélité', robots: { index: false } };

const points = (n: number) => `${formatNumber(n)} point${Math.abs(n) > 1 ? 's' : ''}`;

export default async function LoyaltyPage() {
  const { customer } = await requireCustomer('/compte/fidelite');
  const summary = await loyaltySummary(customer.id);
  const { rules } = summary;

  return (
    <>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Ma fidélité</h1>
      {!rules ? (
        <EmptyState title="Programme de fidélité fermé" icon={Award}>
          {summary.balance > 0 ? `Vous avez ${points(summary.balance)}. Ils restent acquis et pourront être utilisés à la réouverture du programme.` : 'Le programme de fidélité n’est pas encore ouvert.'}
        </EmptyState>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="chamfer flex flex-col gap-2 bg-blue-900 p-6 text-white">
              <p className="font-mono text-xs tracking-[0.12em] text-yellow-500">MON SOLDE</p>
              <p className="font-display text-5xl leading-none font-bold">{formatNumber(summary.balance)} <span className="text-2xl">pts</span></p>
              <p className="text-blue-100">Soit {fcfa(summary.value)} de réduction.</p>
              <p className="mt-2 text-sm text-blue-100">
                1 point pour {fcfa(BigInt(rules.spendPerPoint))} d’achat (hors livraison), crédité à la remise de la commande.
                1 point = {fcfa(BigInt(rules.pointValue))} de réduction.
              </p>
            </div>
            <Card title="Convertir mes points">
              {summary.balance >= rules.minRedeem ? (
                <ActionForm action={redeemPointsAction} success="toast" className="flex flex-col gap-3">
                  <TextField label="Points à convertir" name="points" type="number" min={rules.minRedeem} max={summary.balance} defaultValue={summary.balance} required
                    hint={`Entre ${points(rules.minRedeem)} et ${points(summary.balance)}. Vous recevez un code de réduction personnel, utilisable une fois${rules.voucherDays ? ` pendant ${rules.voucherDays} jours` : ''}.`} />
                  <SubmitButton className="self-start" pendingLabel="Conversion…">Obtenir mon bon</SubmitButton>
                </ActionForm>
              ) : (
                <p className="text-sm text-steel-700">Encore {points(rules.minRedeem - summary.balance)} avant votre premier bon de réduction.</p>
              )}
            </Card>
          </div>

          {summary.vouchers.length > 0 && (
            <Card title="Mes bons de réduction">
              <ul className="flex flex-col gap-2">
                {summary.vouchers.map((v) => (
                  <li key={v.code} className="flex flex-wrap items-center gap-3 rounded-sm border border-dashed border-orange-500 bg-orange-50 px-4 py-3">
                    <Ticket size={22} strokeWidth={1.75} className="text-orange-600" aria-hidden="true" />
                    <span className="font-mono text-lg font-bold tracking-wider">{v.code}</span>
                    <span className="font-semibold">−{fcfa(BigInt(v.value))}</span>
                    <span className="text-sm text-steel-700">{v.endsAt ? `valable jusqu’au ${formatDate(v.endsAt)}` : 'sans date limite'}</span>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-steel-500">Saisissez le code dans votre panier, connecté à votre compte. Il ne se cumule pas avec les articles déjà en promotion.</p>
              <ButtonLink href="/panier" variant="outline" size="sm" className="self-start">Aller au panier</ButtonLink>
            </Card>
          )}
        </>
      )}

      <Card title="Historique">
        {summary.history.length ? (
          <ul className="flex flex-col divide-y divide-steel-100">
            {summary.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="flex flex-col">
                  <span className="font-semibold">{h.label}</span>
                  <span className="text-sm text-steel-500">{LOYALTY_TYPE_LABELS[h.type]} · {formatDateTime(h.createdAt)}</span>
                </span>
                <span className={`font-display text-xl font-bold tabular-nums ${h.points > 0 ? 'text-success-700' : 'text-steel-700'}`}>{h.points > 0 ? '+' : '−'}{points(Math.abs(h.points))}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-steel-700">Aucun mouvement pour l’instant : vos points apparaîtront ici après votre première commande remise.</p>
        )}
      </Card>
    </>
  );
}
