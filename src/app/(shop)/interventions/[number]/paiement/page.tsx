import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Smartphone } from 'lucide-react';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getSessionUser } from '@/modules/identity/session';
import { getInterventionForCustomer } from '@/modules/interventions';
import { activePaymentForInvoice, failureLabel, lastOnlinePaymentForInvoice, listOperators, maskMsisdn, predictOperator, toMsisdn } from '@/modules/payments';
import { onlinePaymentAvailable } from '@/modules/sales';
import { Alert, fcfa } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { PaymentWaiting } from '../../../_payment/waiting';
import { pollInterventionPaymentAction, startInterventionPaymentAction } from '../../actions';

export const metadata: Metadata = { title: 'Payer ma facture d’atelier', robots: { index: false, follow: false } };

/** Règlement Mobile Money du solde d'une facture d'atelier, depuis le lien de suivi. */
export default async function InterventionPaymentPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ number }, { t }] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
  const i = await getInterventionForCustomer(decodeURIComponent(number), { customerId, token: t ?? null });
  if (!i) notFound();
  const trackingHref = `/interventions/${i.number}${t ? `?t=${t}` : ''}`;
  if (!i.invoice || i.invoice.due <= 0n || !(await onlinePaymentAvailable())) redirect(trackingHref as Route);

  const [active, last, operators] = await Promise.all([activePaymentForInvoice(i.invoice.id), lastOnlinePaymentForInvoice(i.invoice.id), listOperators()]);
  const defaultMsisdn = last?.payerMsisdn ?? toMsisdn(i.contactPhone ?? '');
  const predicted = last?.providerChannel ?? (defaultMsisdn ? await predictOperator(defaultMsisdn) : null);
  const operatorName = (code: string | null) => operators.find((o) => o.code === code)?.name ?? code;

  return (
    <div className="container-rsa flex max-w-2xl flex-col gap-6 py-8 lg:py-12">
      <p className="text-sm"><Link href={trackingHref as Route}>← Suivi {i.number}</Link></p>
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Paiement Mobile Money</h1>
      <div className="chamfer flex items-baseline justify-between gap-3 bg-blue-900 p-5 text-white">
        <span className="text-sm font-semibold tracking-wider uppercase">Facture {i.invoice.number}</span>
        <span className="font-display text-4xl font-bold tabular-nums">{fcfa(i.invoice.due)}</span>
      </div>

      {active ? (
        <section className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-6">
          <Smartphone size={40} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
          <h2 className="font-display text-2xl font-bold uppercase">Validez sur votre téléphone</h2>
          <p className="text-steel-700">
            Une demande de paiement de <strong>{fcfa(active.amount)}</strong> a été envoyée au <strong className="font-mono">{maskMsisdn(active.payerMsisdn)}</strong> ({operatorName(active.providerChannel)}).
            Validez-la avec votre code secret Mobile Money.
          </p>
          <PaymentWaiting poll={pollInterventionPaymentAction.bind(null, i.number, t ?? null)} paidHref={`/interventions/${i.number}?${new URLSearchParams({ ...(t ? { t } : {}), paye: '1' })}`} />
          <p className="text-xs text-steel-500">Pas de demande reçue ? Vérifiez le numéro et le solde, puis patientez : la demande expire automatiquement si elle n’est pas validée.</p>
        </section>
      ) : (
        <section className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-white p-6">
          {last?.status === 'failed' && (
            <Alert tone="danger" title="Le paiement n’a pas abouti">Motif : {failureLabel(last.failureCode)} Vous pouvez réessayer, éventuellement avec un autre numéro.</Alert>
          )}
          {!operators.length ? (
            <Alert tone="warning" title="Mobile Money momentanément indisponible">Réessayez dans quelques minutes, ou réglez au comptoir du garage.</Alert>
          ) : (
            <ActionForm action={startInterventionPaymentAction} success="none">
              <input type="hidden" name="number" value={i.number} />
              <input type="hidden" name="token" value={t ?? ''} />
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-sm font-semibold">Opérateur</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {operators.map((o, n) => (
                    <label key={o.code} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-sm border border-steel-300 p-4 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50">
                      <input type="radio" name="operator" value={o.code} defaultChecked={predicted ? o.code === predicted : n === 0} className="size-5 accent-blue-600" />
                      <span className="font-semibold">{o.name}</span>
                      {o.status === 'DELAYED' && <span className="text-xs text-warning-800">· lent en ce moment</span>}
                    </label>
                  ))}
                </div>
              </fieldset>
              <TextField label="Numéro Mobile Money" name="phone" type="tel" autoComplete="tel" defaultValue={defaultMsisdn ? `+${defaultMsisdn}` : (i.contactPhone ?? '')} required hint="Le numéro qui va valider le paiement." />
              <SubmitButton size="lg" pendingLabel="Envoi de la demande…">Payer {fcfa(i.invoice.due)}</SubmitButton>
            </ActionForm>
          )}
        </section>
      )}
    </div>
  );
}
