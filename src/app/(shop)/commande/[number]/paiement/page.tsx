import type { Metadata } from 'next';
import type { Route } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Smartphone } from 'lucide-react';
import { activePaymentForInvoice, activePaymentForOrder, failureLabel, lastOnlinePaymentForInvoice, lastOnlinePaymentForOrder, listOperators, maskMsisdn, predictOperator, toMsisdn } from '@/modules/payments';
import { getOrderForCustomer } from '@/modules/sales';
import { Alert, fcfa, formatDate, formatDateTime } from '@/ui/display';
import { BackButton } from '@/ui/back-button';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { getCartOwner } from '../../../context';
import { PaymentWaiting } from '../../../_payment/waiting';
import { pollPaymentAction, startPaymentAction } from '../../actions';

export const metadata: Metadata = { title: 'Paiement Mobile Money', robots: { index: false, follow: false } };

export default async function PaymentPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ number }, { t }] = await Promise.all([params, searchParams]);
  const { customerId } = await getCartOwner();
  const order = await getOrderForCustomer(decodeURIComponent(number), { customerId, token: t ?? null });
  if (!order) notFound();
  const orderHref = `/commande/${order.number}${t ? `?t=${t}` : ''}` as Route;
  // Vente à crédit : on règle la facture émise à la remise (solde restant).
  const credit = order.paymentMethod === 'on_account' && order.credit && order.credit.due > 0n ? order.credit : null;
  // Solde après un acompte versé au garage : payable en ligne aussi.
  const balance = order.paymentMethod !== 'on_account' && order.amountPaid > 0n && order.status !== 'completed';
  if ((order.paymentMethod !== 'mobile_money_online' && !credit && !balance) || order.paymentStatus === 'paid' || order.status === 'cancelled') redirect(orderHref);

  const [active, last, operators] = await Promise.all(
    credit ? [activePaymentForInvoice(credit.id), lastOnlinePaymentForInvoice(credit.id), listOperators()] : [activePaymentForOrder(order.id), lastOnlinePaymentForOrder(order.id), listOperators()],
  );
  const due = credit ? credit.due : order.grandTotal - order.amountPaid;
  const defaultMsisdn = last?.payerMsisdn ?? toMsisdn(order.contactPhone);
  const predicted = last?.providerChannel ?? (defaultMsisdn ? await predictOperator(defaultMsisdn) : null);
  const operatorName = (code: string | null) => operators.find((o) => o.code === code)?.name ?? code;

  return (
    <div className="container-rsa flex max-w-2xl flex-col gap-6 py-8 lg:py-12">
      <BackButton href={orderHref} label={`Commande ${order.number}`} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Paiement Mobile Money</h1>
      <div className="chamfer flex items-baseline justify-between gap-3 bg-blue-900 p-5 text-white">
        <span className="text-sm font-semibold tracking-wider uppercase">Montant à payer</span>
        <span className="font-display text-4xl font-bold tabular-nums">{fcfa(due)}</span>
      </div>

      {active ? (
        <section className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-6">
          <Smartphone size={40} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
          <h2 className="font-display text-2xl font-bold uppercase">Validez sur votre téléphone</h2>
          <p className="text-steel-700">
            Une demande de paiement de <strong>{fcfa(active.amount)}</strong> a été envoyée au <strong className="font-mono">{maskMsisdn(active.payerMsisdn)}</strong> ({operatorName(active.providerChannel)}).
            Validez-la avec votre code secret Mobile Money.
          </p>
          <PaymentWaiting poll={pollPaymentAction.bind(null, order.number, t ?? null)} paidHref={`/commande/${order.number}?${new URLSearchParams({ ...(t ? { t } : {}), paye: '1' })}`} />
          <p className="text-xs text-steel-500">Pas de demande reçue ? Vérifiez le numéro et le solde, puis patientez : la demande expire automatiquement si elle n’est pas validée.</p>
        </section>
      ) : (
        <section className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-6">
          {last?.status === 'failed' && (
            <Alert tone="danger" title="Le paiement n’a pas abouti">Motif : {failureLabel(last.failureCode)} Vous pouvez réessayer, éventuellement avec un autre numéro.</Alert>
          )}
          {!operators.length ? (
            <Alert tone="warning" title="Mobile Money momentanément indisponible">Réessayez dans quelques minutes, ou contactez-nous pour régler autrement.</Alert>
          ) : (
            <ActionForm action={startPaymentAction} success="none">
              <input type="hidden" name="orderId" value={order.id} />
              <input type="hidden" name="token" value={t ?? ''} />
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-sm font-semibold">Opérateur</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {operators.map((o, i) => (
                    <label key={o.code} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-sm border border-steel-300 p-4 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50">
                      <input type="radio" name="operator" value={o.code} defaultChecked={predicted ? o.code === predicted : i === 0} className="size-5 accent-blue-600" />
                      <span className="font-semibold">{o.name}</span>
                      {o.status === 'DELAYED' && <span className="text-xs text-warning-800">· lent en ce moment</span>}
                    </label>
                  ))}
                </div>
              </fieldset>
              <TextField label="Numéro Mobile Money" name="phone" type="tel" autoComplete="tel" defaultValue={defaultMsisdn ? `+${defaultMsisdn}` : order.contactPhone} required hint="Le numéro qui va valider le paiement." />
              <SubmitButton size="lg" pendingLabel="Envoi de la demande…">Payer {fcfa(due)}</SubmitButton>
            </ActionForm>
          )}
          {credit && <p className="text-sm text-steel-700">Facture {credit.number}{credit.dueDate ? `, à régler avant le ${formatDate(new Date(`${credit.dueDate}T12:00:00Z`))}` : ''}.</p>}
          {order.reservedUntil && <p className="text-sm text-steel-700">Articles réservés jusqu’au {formatDateTime(order.reservedUntil)}.</p>}
        </section>
      )}
    </div>
  );
}
