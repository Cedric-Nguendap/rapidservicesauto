import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FileDown } from 'lucide-react';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getSessionUser } from '@/modules/identity/session';
import { formatValidUntil, getQuoteForCustomer, LINE_TYPES, QUOTE_STATUSES } from '@/modules/quotes';
import { formatQuantity, QUOTE_TONES, quotePdfHref } from '@/app/_shared/quotes';
import { priceBasis, taxBreakdown } from '@/platform/money/tax';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, Card, fcfa, Pill } from '@/ui/display';
import { ActionForm, SubmitButton, TextArea } from '@/ui/form';
import { decideQuoteAction } from '../../garage/actions';

export const metadata: Metadata = { title: 'Mon devis', robots: { index: false, follow: false } };

type Props = { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> };

export default async function CustomerQuotePage({ params, searchParams }: Props) {
  const [{ number }, query] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
  const q = await getQuoteForCustomer(number, { customerId, token: query.t ?? null });
  if (!q) notFound();
  const r = q.revision;
  const tax = taxBreakdown(r);
  const subtotals = [
    ['Main-d’œuvre', r.subtotalLabor], ['Pièces', r.subtotalParts], ['Frais', r.subtotalFees],
  ].filter(([, v]) => (v as bigint) > 0n) as [string, bigint][];

  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Garage', href: '/garage' }, { label: `Devis ${q.number}` }]} />
      <header className="flex flex-col gap-2">
        <p className="font-mono text-sm text-steel-500">{q.number}{r.revisionNumber > 1 ? ` · version ${r.revisionNumber}` : ''}</p>
        <h1 className="font-display text-3xl font-bold text-blue-900 uppercase sm:text-4xl">Devis atelier</h1>
        <p className="flex flex-wrap items-center gap-3">
          <Pill tone={q.superseded ? 'info' : QUOTE_TONES[q.status]}>{q.superseded ? 'Nouvelle version en préparation' : QUOTE_STATUSES[q.status]}</Pill>
          <span className="text-sm text-steel-700">Valable jusqu’au {formatValidUntil(r.validUntil)}</span>
        </p>
      </header>

      {q.status === 'accepted' && <Alert tone="success" title="Devis accepté">Merci. Le garage vous contacte pour planifier les travaux.</Alert>}
      {q.status === 'rejected' && <Alert tone="info" title="Devis refusé">Votre réponse est enregistrée. Le garage peut vous proposer une nouvelle version.</Alert>}
      {q.superseded && <Alert tone="info" title="Version en cours de révision">Le garage prépare une nouvelle version de ce devis ; vous la recevrez par SMS ou e-mail.</Alert>}
      {q.status === 'cancelled' && <Alert tone="info" title="Devis annulé">Ce devis n’est plus valable. Contactez le garage pour toute question.</Alert>}
      {!q.superseded && (q.status === 'expired' || (q.status === 'sent' && q.expired)) && (
        <Alert tone="warning" title="Devis expiré">La date de validité est dépassée. Contactez le garage pour obtenir un devis à jour.</Alert>
      )}

      <Card title="Détail">
        <p className="text-sm text-steel-700">{q.contactName}{q.vehicleLabel ? ` · ${q.vehicleLabel}` : ''}</p>
        <ul className="flex flex-col divide-y divide-steel-100">
          {q.lines.map((l) => (
            <li key={l.id} className="flex items-start justify-between gap-4 py-3">
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold">{l.description}</span>
                <span className="text-sm text-steel-500">{LINE_TYPES[l.lineType]} · {formatQuantity(l.quantity)} × {fcfa(l.unitPrice)}{priceBasis(r)}</span>
              </span>
              <span className={`shrink-0 font-semibold tabular-nums ${l.lineTotal < 0n ? 'text-success-700' : ''}`}>
                {l.lineTotal < 0n ? `−${fcfa(-l.lineTotal)}` : fcfa(l.lineTotal)}
              </span>
            </li>
          ))}
        </ul>
        <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 border-t border-steel-200 pt-3 text-sm">
          {subtotals.map(([label, value]) => (
            <div key={label} className="flex justify-between"><dt>{label}</dt><dd className="tabular-nums">{fcfa(value)}</dd></div>
          ))}
          {r.discountTotal > 0n && <div className="flex justify-between"><dt>Remise</dt><dd className="tabular-nums">−{fcfa(r.discountTotal)}</dd></div>}
          {tax.before.map(([label, amount]) => <div key={label} className="flex justify-between"><dt>{label}</dt><dd className="tabular-nums">{fcfa(amount)}</dd></div>)}
          <div className="mt-1 flex items-baseline justify-between bg-blue-900 px-3 py-2 text-white">
            <dt className="font-semibold">{tax.totalLabel}</dt><dd className="font-display text-2xl font-bold tabular-nums">{fcfa(r.grandTotal)}</dd>
          </div>
          {tax.after.map(([label, amount]) => <div key={label} className="flex justify-between text-steel-500"><dt>{label}</dt><dd className="tabular-nums">{fcfa(amount)}</dd></div>)}
        </dl>
        {r.notesToCustomer && <p className="rounded-sm bg-steel-100 p-3 text-sm whitespace-pre-line">{r.notesToCustomer}</p>}
      </Card>

      {q.canDecide && (
        <section className="chamfer flex flex-col gap-4 bg-yellow-500 p-6 text-blue-900" aria-labelledby="decision">
          <h2 id="decision" className="font-display text-2xl font-bold uppercase">Votre réponse</h2>
          <p>En acceptant, vous autorisez le garage à réaliser les travaux décrits pour {fcfa(r.grandTotal)}. Toute opération supplémentaire fera l’objet d’un nouveau devis.</p>
          <ActionForm action={decideQuoteAction} success="toast">
            <input type="hidden" name="number" value={q.number} />
            <input type="hidden" name="t" value={q.token} />
            <TextArea label="Commentaire (facultatif)" name="comment" rows={2} placeholder="Disponibilités, question…" />
            <div className="flex flex-wrap gap-3">
              <SubmitButton variant="dark" name="decision" value="accepted">Accepter le devis</SubmitButton>
              <SubmitButton variant="white" name="decision" value="rejected">Refuser</SubmitButton>
            </div>
          </ActionForm>
        </section>
      )}

      <div className="flex flex-wrap gap-3">
        <ButtonLink href={quotePdfHref(r.id, q.token)} variant="outline" target="_blank"><FileDown size={18} strokeWidth={1.75} aria-hidden="true" />Télécharger le PDF</ButtonLink>
        <ButtonLink href="/garage" variant="neutral">Le garage</ButtonLink>
      </div>
    </div>
  );
}
