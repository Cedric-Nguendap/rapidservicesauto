import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { FileDown } from 'lucide-react';
import { listServices } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { DECISION_CHANNELS, formatValidUntil, getQuote, LINE_TYPES, QUOTE_KINDS, QUOTE_STATUSES } from '@/modules/quotes';
import { priceBasis, taxBreakdown } from '@/platform/money/tax';
import { can } from '@/platform/rbac';
import { getVatRateBps } from '@/platform/settings';
import { formatQuantity, QUOTE_TONES, quotePdfHref } from '@/app/_shared/quotes';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, Card, Details, fcfa, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { cancelQuoteAction, recordQuoteDecisionAction, reviseQuoteAction } from '../actions';
import { QuoteEditor } from './quote-editor';

export const metadata: Metadata = { title: 'Devis' };

const money = (v: bigint) => (v < 0n ? `−${fcfa(-v)}` : fcfa(v));

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('quotes.read');
  const { id } = await params;
  const q = /^[0-9a-f-]{36}$/i.test(id) ? await getQuote(actor, id) : null;
  if (!q) notFound();
  const manage = can(actor, 'quotes.manage');
  const r = q.current;
  const tax = taxBreakdown(r);
  const editing = manage && q.status === 'draft';
  const services = editing && can(actor, 'garage.read') ? (await listServices(actor)).filter((s) => s.isActive) : [];
  const wasSent = q.revisions.some((v) => v.frozenAt);

  return (
    <>
      <Breadcrumbs items={[{ label: 'Devis', href: '/admin/devis' }, { label: q.number }]} />
      <PageHeader title={`Devis ${q.number}`} subtitle={`${q.contactName}${q.vehicleLabel ? ` · ${q.vehicleLabel}` : ''} · version ${r.revisionNumber}`}>
        <Pill tone={QUOTE_TONES[q.status]}>{QUOTE_STATUSES[q.status]}</Pill>
        <ButtonLink href={quotePdfHref(r.id)} variant="neutral" size="sm" target="_blank"><FileDown size={16} strokeWidth={1.75} aria-hidden="true" />PDF</ButtonLink>
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          {editing ? (
            <QuoteEditor
              quoteId={q.id} validUntil={r.validUntil} notes={r.notesToCustomer} taxRateBps={await getVatRateBps()}
              services={services.map((s) => ({ id: s.id, name: s.name, price: s.price?.toString() ?? null }))}
              initial={q.lines.map((l) => ({
                key: l.id, lineType: l.lineType, description: l.description, quantity: l.quantity.replace(/\.00$/, ''), unitPrice: l.unitPrice.toString(),
                serviceId: l.serviceId, variantId: l.variantId,
              }))}
            />
          ) : (
            <Card title={`Lignes · version ${r.revisionNumber}`}>
              <ul className="flex flex-col divide-y divide-steel-100">
                {q.lines.map((l) => (
                  <li key={l.id} className="flex items-start justify-between gap-4 py-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="font-semibold">{l.description}</span>
                      <span className="text-sm text-steel-500">{LINE_TYPES[l.lineType]} · {formatQuantity(l.quantity)} × {fcfa(l.unitPrice)}{priceBasis(r)}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{money(l.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 border-t border-steel-200 pt-3 text-sm">
                <div className="flex justify-between"><dt>Main-d’œuvre</dt><dd className="tabular-nums">{fcfa(r.subtotalLabor)}</dd></div>
                <div className="flex justify-between"><dt>Pièces</dt><dd className="tabular-nums">{fcfa(r.subtotalParts)}</dd></div>
                {r.subtotalFees > 0n && <div className="flex justify-between"><dt>Frais</dt><dd className="tabular-nums">{fcfa(r.subtotalFees)}</dd></div>}
                {r.discountTotal > 0n && <div className="flex justify-between"><dt>Remise</dt><dd className="tabular-nums">−{fcfa(r.discountTotal)}</dd></div>}
                {tax.before.map(([label, amount]) => <div key={label} className="flex justify-between"><dt>{label}</dt><dd className="tabular-nums">{fcfa(amount)}</dd></div>)}
                <div className="mt-1 flex items-baseline justify-between border-t border-steel-200 pt-2">
                  <dt className="font-semibold">{tax.totalLabel}</dt><dd className="font-display text-2xl font-bold tabular-nums">{fcfa(r.grandTotal)}</dd>
                </div>
                {tax.after.map(([label, amount]) => <div key={label} className="flex justify-between text-steel-500"><dt>{label}</dt><dd className="tabular-nums">{fcfa(amount)}</dd></div>)}
              </dl>
              {r.notesToCustomer && <p className="rounded-sm bg-steel-100 p-3 text-sm whitespace-pre-line">{r.notesToCustomer}</p>}
              <p className="text-sm text-steel-500">Valable jusqu’au {formatValidUntil(r.validUntil)}{r.sentAt ? ` · envoyé le ${formatDateTime(r.sentAt)}` : ''}</p>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Client">
            <Details items={[
              ['Contact', <span key="c">{q.contactName}{q.contactPhone && <> · <a href={`tel:${q.contactPhone}`}>{q.contactPhone}</a></>}{q.contactEmail ? ` · ${q.contactEmail}` : ''}</span>],
              ['Véhicule', q.vehicleLabel ?? '—'],
              ['Type', QUOTE_KINDS[q.kind]],
              ...(q.requestNumber && q.requestId ? [['Demande', <Link key="d" href={`/admin/demandes/${q.requestId}` as Route}>{q.requestNumber}</Link>] as [string, ReactNode]] : []),
              ...(q.appointmentNumber && q.appointmentId ? [['Rendez-vous', <Link key="r" href={`/admin/rendez-vous/${q.appointmentId}` as Route}>{q.appointmentNumber}</Link>] as [string, ReactNode]] : []),
            ]} />
            {can(actor, 'customers.read') && <Link href={`/admin/clients/${q.customerId}` as Route} className="text-sm">Voir la fiche client</Link>}
            {wasSent && (
              <TextField label="Lien du client" name="url" readOnly defaultValue={q.url} hint="Le client consulte et répond au devis depuis ce lien (envoyé par SMS ou e-mail)." />
            )}
          </Card>

          {manage && q.status === 'sent' && (
            <Card title="Réponse donnée au garage">
              <ActionForm action={recordQuoteDecisionAction} success="toast">
                <input type="hidden" name="id" value={q.id} />
                <SelectField label="Reçue" name="channel" defaultValue="counter" options={[{ value: 'counter', label: DECISION_CHANNELS.counter }, { value: 'phone', label: DECISION_CHANNELS.phone }]} />
                <TextArea label="Commentaire" name="comment" rows={2} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton size="sm" name="decision" value="accepted">Le client accepte</SubmitButton>
                  <SubmitButton size="sm" variant="outline" name="decision" value="rejected">Le client refuse</SubmitButton>
                </div>
              </ActionForm>
            </Card>
          )}

          {q.status === 'accepted' && can(actor, 'interventions.manage') && (
            <Card title="Travaux">
              <p className="text-sm text-steel-700">Le client a accepté : ouvrez l’intervention à l’arrivée du véhicule. Les lignes de main-d’œuvre deviennent ses tâches.</p>
              <ButtonLink href={`/admin/interventions/nouvelle?devis=${q.id}`} size="sm" className="self-start">Ouvrir l’intervention</ButtonLink>
            </Card>
          )}

          {manage && (q.status === 'sent' || q.status === 'rejected' || q.status === 'expired') && (
            <Card title="Modifier le devis">
              <p className="text-sm text-steel-700">La version envoyée reste consultable. La nouvelle version reprend ses lignes ; le client la reçoit à l’envoi.</p>
              <ActionButton action={reviseQuoteAction} fields={{ id: q.id }} variant="outline" className="self-start">Créer une nouvelle version</ActionButton>
            </Card>
          )}

          <Card title="Versions">
            <ol className="flex flex-col divide-y divide-steel-100 text-sm">
              {q.revisions.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex flex-col">
                    <span className="font-semibold">Version {v.revisionNumber} · {fcfa(v.grandTotal)}</span>
                    <span className="text-steel-500">{v.sentAt ? `Envoyée le ${formatDateTime(v.sentAt)}` : 'Brouillon'}{v.id === q.acceptedRevisionId ? ' · acceptée' : ''}</span>
                  </span>
                  <a href={quotePdfHref(v.id)} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-1"><FileDown size={16} strokeWidth={1.75} aria-hidden="true" />PDF</a>
                </li>
              ))}
            </ol>
          </Card>

          {q.decisions.length > 0 && (
            <Card title="Réponses du client">
              <ol className="flex flex-col gap-2 text-sm">
                {q.decisions.map((d) => (
                  <li key={d.id} className="flex flex-col">
                    <span><span className="font-semibold">{d.decision === 'accepted' ? 'Accepté' : 'Refusé'}</span> · {DECISION_CHANNELS[d.channel].toLowerCase()} · {formatDateTime(d.decidedAt)}</span>
                    {d.comment && <span className="text-steel-700">« {d.comment} »</span>}
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {manage && ['draft', 'sent', 'accepted', 'rejected', 'expired'].includes(q.status) && (
            <Card title="Annuler le devis">
              <ActionForm action={cancelQuoteAction} success="toast" confirm="Annuler ce devis ? Le client ne pourra plus y répondre.">
                <input type="hidden" name="id" value={q.id} />
                <TextField label="Motif" name="reason" required />
                <SubmitButton size="sm" variant="danger" className="self-start">Annuler le devis</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
