import type { Metadata, Route } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Circle, Play, Square, Timer } from 'lucide-react';
import { requireStaff } from '@/modules/identity/session';
import {
  BILLABLE_TYPES, formatMinutes, getIntervention, getInvoiceDraft, listMechanics, mechanicCanMove, nextPhases, PART_STATUSES, PHASES, type Phase,
} from '@/modules/interventions';
import { customerDebts } from '@/modules/billing';
import { COUNTER_METHOD_LABELS, listPaymentsForInvoice } from '@/modules/payments';
import { onlinePaymentAvailable } from '@/modules/sales';
import { checkPaymentAction } from '../../commandes/actions';
import { MobileMoneyRequest } from '../../_components/mobile-money-request';
import { QUOTE_STATUSES } from '@/modules/quotes';
import { can } from '@/platform/rbac';
import { toLocalInput } from '@/platform/time';
import { MEDIA_PHASES, PART_TONES, PHASE_ACTIONS, PHASE_TONES } from '@/app/_shared/interventions';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, Card, Details, fcfa, formatDate, formatDateTime, formatTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { FileDrop } from '@/ui/file-drop';
import {
  addNoteAction, addPhotosAction, addTaskAction, assignAction, changePhaseAction, collectInvoiceAction, requestInterventionMobileMoneyAction, interventionPurchaseOrderAction, invoiceFollowupAction, partAction, releaseAction, remindInvoiceAction,
  saveDetailsAction, taskStatusAction, timerAction, unassignAction,
} from '../actions';
import { PlanMaintenanceForm } from '../maintenance-form';
import { InvoiceForm } from './invoice-form';
import { PartPicker } from './part-picker';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Intervention' };

const OPEN: Phase[] = ['intake', 'diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'done', 'ready'];

/** Phases où l'on fixe le prochain entretien (travaux engagés ou terminés). */
const MAINTENANCE_PHASES: Phase[] = ['in_progress', 'done', 'ready', 'released'];

export default async function InterventionPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('interventions.manage', 'interventions.assigned');
  const { id } = await params;
  const i = /^[0-9a-f-]{36}$/i.test(id) ? await getIntervention(actor, id) : null;
  if (!i) notFound();
  const manager = can(actor, 'interventions.manage');
  const open = OPEN.includes(i.phase);
  // Véhicule prêt avec un reste à payer : la restitution passe par le panneau dédié (encaissement, motif, échéance).
  const owing = !!i.invoice && i.invoice.due > 0n;
  const moves = nextPhases(i.phase).filter((p) => (manager || mechanicCanMove(i.phase, p)) && !(p === 'released' && owing));
  const releaseWithDebt = owing && nextPhases(i.phase).includes('released') && (manager || mechanicCanMove(i.phase, 'released'));
  const collect = can(actor, 'payments.collect');
  // Autres factures non réglées du client (alerte à l'ouverture de la fiche).
  const debts = can(actor, 'invoices.read') ? await customerDebts(i.customerId) : null;
  const otherDebt = debts ? debts.invoices.filter((d) => d.id !== i.invoice?.id) : [];
  const mechanics = manager && open ? await listMechanics() : [];
  const fields = { id: i.id };
  const needsReason = i.phase === 'awaiting_approval' || i.phase === 'ready' || moves.includes('cancelled');
  const billing = can(actor, 'invoices.read') || can(actor, 'invoices.manage');
  const draft = !i.invoice && can(actor, 'invoices.manage') && i.phase !== 'cancelled' ? await getInvoiceDraft(actor, i.id) : null;
  // Mobile Money : demandes en attente de validation par le client, et possibilité d'en envoyer une.
  const onlineOn = collect && owing && (await onlinePaymentAvailable());
  const pendingMobile = i.invoice && collect
    ? (await listPaymentsForInvoice(i.invoice.id)).filter((p) => p.provider === 'pawapay' && ['initiated', 'submitted', 'pending'].includes(p.status))
    : [];

  return (
    <>
      <Breadcrumbs items={manager ? [{ label: 'Interventions', href: '/admin/interventions' }, { label: i.number }] : [{ label: 'Mes interventions', href: '/admin/atelier' }, { label: i.number }]} />
      <PageHeader title={i.vehicleLabel ?? i.number} subtitle={<span><span className="font-mono">{i.number}</span> · {i.contactName} · reçu le {formatDateTime(i.checkedInAt)}</span>}>
        <Pill tone={PHASE_TONES[i.phase]}>{PHASES[i.phase]}</Pill>
      </PageHeader>

      {otherDebt.length > 0 && (
        <Alert tone="warning" title={`Ce client doit déjà ${fcfa(otherDebt.reduce((s, d) => s + d.due, 0n))}`}>
          {otherDebt.length} autre(s) facture(s) non réglée(s) : {otherDebt.map((d) => `${d.number} (${fcfa(d.due)}${d.overdue ? ', en retard' : ''})`).join(', ')}.
          {can(actor, 'customers.read') && <> <Link href={`/admin/clients/${i.customerId}` as Route}>Voir la fiche client</Link></>}
        </Alert>
      )}

      {releaseWithDebt && i.invoice && (
        <section aria-label="Restitution du véhicule" className="flex flex-col gap-3 rounded-sm border border-yellow-600 bg-white p-4">
          <h2 className="font-display text-xl font-bold uppercase">Restituer avec un reste à payer</h2>
          <p className="text-sm">Il reste <strong className="tabular-nums">{fcfa(i.invoice.due)}</strong> à payer sur la facture {i.invoice.number}. Encaissez maintenant tout ou partie ; s’il reste un montant, indiquez l’accord passé avec le client et, si possible, une échéance : le client sera relancé.</p>
          <ActionForm action={releaseAction} success="toast" className="flex flex-col gap-3">
            <input type="hidden" name="id" value={i.id} />
            {collect && (
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField label="Montant encaissé maintenant (FCFA)" name="collectAmount" inputMode="numeric" hint="Vide : rien n’est encaissé." />
                <SelectField label="Moyen de paiement" name="method" defaultValue="cash_counter" options={Object.entries(COUNTER_METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
              </div>
            )}
            <TextArea label="Motif ou accord avec le client" name="note" rows={2} maxLength={500} hint="Obligatoire s’il reste un montant à payer après l’encaissement." />
            <TextField label="Échéance de paiement" name="dueDate" type="date" className="sm:max-w-56" />
            <SubmitButton size="md" className="self-start">Restituer le véhicule</SubmitButton>
          </ActionForm>
        </section>
      )}

      {moves.length > 0 && (
        <section aria-label="Étape suivante" className="rounded-sm border border-steel-200 bg-white p-4">
          <ActionForm action={changePhaseAction} success="toast" className="flex flex-col gap-3">
            <input type="hidden" name="id" value={i.id} />
            {needsReason && (
              <TextField label="Motif (annulation, dérogation)" name="note"
                hint={i.phase === 'awaiting_approval' ? 'Sans devis accepté, le responsable indique pourquoi il poursuit.' : i.phase === 'ready' && !i.invoice ? 'Aucune facture : motif obligatoire pour restituer.' : undefined} />
            )}
            <div className="flex flex-wrap gap-2">
              {moves.filter((p) => p !== 'cancelled').map((p) => (
                <SubmitButton key={p} size="md" name="to" value={p} variant={p === 'done' || p === 'ready' || p === 'released' ? 'primary' : 'outline'}>{PHASE_ACTIONS[p]}</SubmitButton>
              ))}
              {moves.includes('cancelled') && <SubmitButton size="md" variant="danger" name="to" value="cancelled">{PHASE_ACTIONS.cancelled}</SubmitButton>}
            </div>
          </ActionForm>
        </section>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="Fiche technique">
            <Details items={[['Problème signalé', <span key="p" className="whitespace-pre-line">{i.reportedProblem}</span>], ['Kilométrage à l’entrée', i.mileageIn !== null ? `${formatNumber(i.mileageIn)} km` : '—']]} />
            {open ? (
              <ActionForm action={saveDetailsAction} success="toast">
                <input type="hidden" name="id" value={i.id} />
                <TextArea label="Diagnostic" name="diagnosis" rows={3} defaultValue={i.diagnosis ?? ''} />
                <TextArea label="Travaux à réaliser" name="workToDo" rows={3} defaultValue={i.workToDo ?? ''} />
                <TextArea label="Observations" name="observations" rows={2} defaultValue={i.observations ?? ''} hint="Usures, défauts constatés, conseils au client." />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Kilométrage" name="mileageIn" type="number" min={0} defaultValue={i.mileageIn ?? ''} />
                  {manager && <TextField label="Fin estimée" name="estimatedCompletionAt" type="datetime-local" defaultValue={i.estimatedCompletionAt ? toLocalInput(i.estimatedCompletionAt) : ''} />}
                </div>
                {manager && <TextArea label="Notes internes" name="internalNotes" rows={2} defaultValue={i.internalNotes ?? ''} hint="Jamais visibles par le client." />}
                <SubmitButton size="sm" variant="outline" className="self-start">Enregistrer la fiche</SubmitButton>
              </ActionForm>
            ) : (
              <Details items={[['Diagnostic', i.diagnosis ?? '—'], ['Travaux', i.workToDo ?? '—'], ['Observations', i.observations ?? '—']]} />
            )}
          </Card>

          <Card title={`Tâches (${i.tasks.filter((t) => t.status === 'done').length}/${i.tasks.filter((t) => t.status !== 'cancelled').length})`}>
            {i.tasks.length === 0 && <p className="text-sm text-steel-500">Aucune tâche.</p>}
            <ul className="flex flex-col divide-y divide-steel-100">
              {i.tasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-1">
                  <span className={`flex items-center gap-2 ${t.status === 'cancelled' ? 'text-steel-500 line-through' : ''}`}>
                    {t.status === 'done' ? <CheckCircle2 size={20} strokeWidth={1.75} className="text-success-600" aria-hidden="true" /> : <Circle size={20} strokeWidth={1.75} className="text-steel-300" aria-hidden="true" />}
                    {t.description}
                  </span>
                  {open && t.status !== 'cancelled' && (
                    <ActionButton action={taskStatusAction} fields={{ taskId: t.id, status: t.status === 'done' ? 'todo' : 'done' }} variant="neutral" className="min-h-11">
                      {t.status === 'done' ? 'Rouvrir' : 'Fait'}
                    </ActionButton>
                  )}
                </li>
              ))}
            </ul>
            {open && (
              <ActionForm action={addTaskAction} success="toast" resetOnSuccess className="flex flex-row flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={i.id} />
                <TextField label="Nouvelle tâche" name="description" required className="min-w-56 flex-1" />
                <SubmitButton size="sm" variant="outline">Ajouter</SubmitButton>
              </ActionForm>
            )}
          </Card>

          <Card title={`Pièces (${i.parts.filter((p) => p.status !== 'cancelled' && p.status !== 'returned').length})`}>
            {i.parts.length === 0 && <p className="text-sm text-steel-500">Aucune pièce.</p>}
            <ul className="flex flex-col divide-y divide-steel-100">
              {i.parts.map((p) => (
                <li key={p.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="flex min-w-0 flex-col">
                    <span className={`font-semibold ${p.status === 'cancelled' ? 'text-steel-500 line-through' : ''}`}>{p.quantity} × {p.description}</span>
                    <span className="text-xs text-steel-500">{p.sku ? <span className="font-mono">{p.sku} · </span> : 'Hors catalogue · '}{fcfa(p.unitPrice)} l’unité</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Pill tone={PART_TONES[p.status]}>{PART_STATUSES[p.status]}</Pill>
                    {open && p.status === 'planned' && p.variantId && <ActionButton action={partAction} fields={{ partId: p.id, op: 'reserve' }} className="min-h-11">Réserver</ActionButton>}
                    {open && (p.status === 'planned' || p.status === 'reserved') && <ActionButton action={partAction} fields={{ partId: p.id, op: 'consume' }} variant="secondary" className="min-h-11">Posée</ActionButton>}
                    {open && (p.status === 'planned' || p.status === 'reserved') && <ActionButton action={partAction} fields={{ partId: p.id, op: 'cancel' }} confirm="Retirer cette pièce ?" className="min-h-11">Retirer</ActionButton>}
                    {open && p.status === 'consumed' && <ActionButton action={partAction} fields={{ partId: p.id, op: 'return' }} confirm="Rendre cette pièce au stock ?" className="min-h-11">Rendre au stock</ActionButton>}
                  </span>
                </li>
              ))}
            </ul>
            {open && <PartPicker interventionId={i.id} allowCustom={manager} />}
          </Card>

          {billing && (
            <Card title="Facturation">
              {i.invoice ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <a href={`/api/documents/facture/${i.invoice.id}`} target="_blank" rel="noopener" className="font-mono font-semibold">Facture {i.invoice.number}</a>
                    <Pill tone={i.invoice.due > 0n ? 'warning' : 'success'}>{i.invoice.due > 0n ? `Reste ${fcfa(i.invoice.due)}` : 'Réglée'}</Pill>
                  </div>
                  <Details items={[
                    ['Total', fcfa(i.invoice.grandTotal)],
                    ['Encaissé', fcfa(i.invoice.paid)],
                    ...(i.invoice.credited > 0n ? [['Avoirs', fcfa(i.invoice.credited)] as [string, string]] : []),
                  ]} />
                  {i.invoice.receipts.length > 0 && (
                    <ul className="flex flex-col gap-1 text-sm">
                      {i.invoice.receipts.map((r) => (
                        <li key={r.id} className="flex justify-between gap-2">
                          <a href={`/api/documents/recu/${r.id}`} target="_blank" rel="noopener" className="font-mono">{r.number}</a>
                          <span className="tabular-nums">{formatDateTime(r.issuedAt)} · {fcfa(r.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {i.invoice.due > 0n && (i.invoice.followup?.dueDate || i.invoice.followup?.note) && (
                    <p className="rounded-sm bg-yellow-50 p-3 text-sm">
                      {i.invoice.followup.dueDate && <>Échéance : <strong>{formatDate(new Date(`${i.invoice.followup.dueDate}T12:00:00Z`))}</strong>{i.invoice.overdue && <> · <strong className="text-danger-700">en retard</strong></>}. </>}
                      {i.invoice.followup.note && <span className="whitespace-pre-line">{i.invoice.followup.note}</span>}
                      {i.invoice.followup.remindersSent > 0 && <span className="block text-steel-700">{i.invoice.followup.remindersSent} relance(s) envoyée(s){i.invoice.followup.lastReminderAt ? `, la dernière le ${formatDateTime(i.invoice.followup.lastReminderAt)}` : ''}.</span>}
                    </p>
                  )}
                  {i.invoice.due > 0n && collect && (
                    <ActionForm key={i.invoice.due.toString()} action={collectInvoiceAction} success="toast" className="flex flex-row flex-wrap items-end gap-3 border-t border-steel-200 pt-4">
                      <input type="hidden" name="invoiceId" value={i.invoice.id} />
                      <TextField label="Montant (FCFA)" name="amount" inputMode="numeric" defaultValue={i.invoice.due.toString()} hint="Un montant inférieur enregistre un paiement partiel." className="w-44" />
                      <SelectField label="Moyen de paiement" name="method" required defaultValue="cash_counter"
                        options={Object.entries(COUNTER_METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
                      <SubmitButton pendingLabel="Encaissement…">Encaisser</SubmitButton>
                    </ActionForm>
                  )}
                  {pendingMobile.map((p) => (
                    <p key={p.id} className="flex flex-wrap items-center gap-2 rounded-sm bg-blue-50 px-3 py-2 text-sm">
                      Demande Mobile Money de <strong className="tabular-nums">{fcfa(p.amount)}</strong> en attente de validation par le client.
                      <ActionButton action={checkPaymentAction} fields={{ paymentId: p.id }} variant="link">Vérifier maintenant</ActionButton>
                    </p>
                  ))}
                  {onlineOn && !pendingMobile.length && <MobileMoneyRequest action={requestInterventionMobileMoneyAction} fields={{ interventionId: i.id }} phone={i.contactPhone} due={i.invoice.due} />}
                  {i.invoice.due > 0n && collect && (
                    <details className="border-t border-steel-200 pt-3">
                      <summary className="cursor-pointer text-sm font-semibold text-blue-600">Échéance et relance</summary>
                      <ActionForm action={invoiceFollowupAction} success="toast" className="mt-3 flex flex-col gap-3">
                        <input type="hidden" name="invoiceId" value={i.invoice.id} />
                        <TextField label="Échéance de paiement" name="dueDate" type="date" defaultValue={i.invoice.followup?.dueDate ?? ''} className="sm:max-w-56" />
                        <TextArea label="Accord avec le client" name="note" rows={2} maxLength={500} defaultValue={i.invoice.followup?.note ?? ''} />
                        <SubmitButton size="sm" variant="outline" className="self-start">Enregistrer l’échéance</SubmitButton>
                      </ActionForm>
                      <ActionButton action={remindInvoiceAction} fields={{ invoiceId: i.invoice.id }} variant="neutral" className="mt-3 min-h-11" confirm="Envoyer maintenant une relance de paiement au client ?">
                        Relancer le client maintenant
                      </ActionButton>
                    </details>
                  )}
                  {i.invoice.due > 0n && <p className="text-sm text-steel-500">Le client peut aussi régler par Mobile Money depuis son lien de suivi.</p>}
                </>
              ) : draft ? (
                <>
                  {draft.lines.length > 0 ? (
                    <ul className="flex flex-col divide-y divide-steel-100 text-sm">
                      {draft.lines.map((l, n) => (
                        <li key={n} className="flex justify-between gap-3 py-2">
                          <span>{l.quantity} × {l.description} <span className="text-steel-500">· {BILLABLE_TYPES[l.lineType].toLowerCase()}</span></span>
                          <span className="tabular-nums">{fcfa(l.lineTotal)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-steel-500">Aucune ligne reprise : sans devis accepté ni pièce posée, ajoutez la main-d’œuvre ci-dessous.</p>
                  )}
                  {draft.invoiceable
                    ? <InvoiceForm interventionId={i.id} baseTotal={draft.totals.grandTotal.toString()} rateBps={draft.tax.rateBps} pricesIncludeTax={draft.tax.pricesIncludeTax} />
                    : <p className="text-sm text-steel-500">La facture s’émet une fois les travaux terminés. Aperçu : {fcfa(draft.totals.total)}{draft.totals.tax > 0n ? ` dont TVA ${fcfa(draft.totals.tax)}` : ''}.</p>}
                </>
              ) : (
                <p className="text-sm text-steel-500">Pas encore de facture.</p>
              )}
            </Card>
          )}

          {manager && i.customerVehicleId && MAINTENANCE_PHASES.includes(i.phase) && (
            <Card title="Prochain entretien" action={
              <Link href={`/admin/clients/${i.customerId}/vehicules/${i.customerVehicleId}` as Route} className="text-sm">Carnet du véhicule</Link>
            }>
              <p className="text-sm text-steel-700">Le client recevra un rappel avant l’échéance (s’il a accepté nos messages).</p>
              <PlanMaintenanceForm vehicleId={i.customerVehicleId} interventionId={i.id} />
            </Card>
          )}

          <Card title="Photos">
            {i.media.length > 0 ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {i.media.map((m) => (
                  <li key={m.id} className="flex flex-col gap-1">
                    <a href={m.url} target="_blank" rel="noreferrer" className="relative block aspect-square overflow-hidden rounded-sm bg-steel-100">
                      <Image src={m.url} alt={`Photo ${MEDIA_PHASES[m.phase].toLowerCase()}`} fill sizes="200px" className="object-cover" unoptimized />
                    </a>
                    <span className="text-xs text-steel-700">{MEDIA_PHASES[m.phase]}{m.visibleToCustomer ? ' · visible client' : ''}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-steel-500">Aucune photo.</p>}
            {open && (
              <ActionForm action={addPhotosAction} success="toast" resetOnSuccess>
                <input type="hidden" name="id" value={i.id} />
                <SelectField label="Moment" name="phase" defaultValue="before" options={Object.entries(MEDIA_PHASES).map(([value, label]) => ({ value, label }))} />
                <FileDrop name="photos" label="Photos" accept="image/jpeg,image/png,image/webp,image/heic" multiple max={10} />
                <CheckboxField name="visibleToCustomer" label="Visible par le client" />
                <SubmitButton size="sm" variant="outline" className="self-start" pendingLabel="Envoi…">Ajouter les photos</SubmitButton>
              </ActionForm>
            )}
          </Card>

          <Card title="Notes">
            <ActionForm action={addNoteAction} success="toast" resetOnSuccess>
              <input type="hidden" name="id" value={i.id} />
              <TextArea label="Note" name="body" rows={2} required />
              <div className="flex flex-wrap gap-2">
                <SubmitButton size="sm" variant="outline" name="visibility" value="internal">Note interne</SubmitButton>
                <SubmitButton size="sm" variant="secondary" name="visibility" value="customer">Message visible par le client</SubmitButton>
              </div>
            </ActionForm>
            <ol className="flex flex-col gap-3 text-sm">
              {i.notes.map(({ note, author }) => (
                <li key={note.id} className={`rounded-sm p-3 ${note.visibility === 'customer' ? 'bg-blue-100' : 'bg-steel-100'}`}>
                  <p className="whitespace-pre-line">{note.body}</p>
                  <p className="mt-1 text-xs text-steel-700">{author ?? 'Système'} · {formatDateTime(note.createdAt)}{note.visibility === 'customer' ? ' · visible par le client' : ''}</p>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Temps passé">
            <p className="flex items-center gap-2 font-display text-3xl font-bold tabular-nums"><Timer size={24} strokeWidth={1.75} aria-hidden="true" className="text-blue-600" />{formatMinutes(i.totalMinutes)}</p>
            {open && i.phase !== 'ready' && (
              i.runningTimer ? (
                <ActionButton action={timerAction} fields={{ ...fields, timer: 'stop' }} variant="danger" size="md"><Square size={18} aria-hidden="true" />Arrêter (démarré à {formatTime(i.runningTimer.startedAt)})</ActionButton>
              ) : (
                <ActionButton action={timerAction} fields={{ ...fields, timer: 'start' }} variant="primary" size="md"><Play size={18} aria-hidden="true" />Démarrer le chronomètre</ActionButton>
              )
            )}
            {i.time.length > 0 && (
              <ul className="flex flex-col gap-1 text-sm">
                {i.time.slice(0, 8).map((t) => (
                  <li key={t.id} className="flex justify-between gap-2"><span>{t.name} · {formatDateTime(t.startedAt)}</span><span className="tabular-nums">{t.durationMinutes ? formatMinutes(t.durationMinutes) : 'en cours'}</span></li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Client">
            <Details items={[
              ['Contact', <span key="c">{i.contactName}{i.contactPhone && <> · <a href={`tel:${i.contactPhone}`}>{i.contactPhone}</a></>}</span>],
              ['Fin estimée', formatDateTime(i.estimatedCompletionAt)],
              ['Bon de commande', i.purchaseOrderNumber],
              ['Devis', i.quote ? (can(actor, 'quotes.read') ? <Link key="q" href={`/admin/devis/${i.quote.id}` as Route}>{i.quote.number} · {QUOTE_STATUSES[i.quote.status].toLowerCase()}</Link> : `${i.quote.number} · ${QUOTE_STATUSES[i.quote.status].toLowerCase()}`) : '—'],
              ...(i.releaseOverride ? [['Restitué sans facture', i.releaseOverride] as [string, string]] : []),
            ]} />
            {manager && can(actor, 'customers.read') && <Link href={`/admin/clients/${i.customerId}` as Route} className="text-sm">Voir la fiche client</Link>}
            {manager && open && !i.quote && can(actor, 'quotes.manage') && (
              <ButtonLink href={`/admin/devis/nouveau?intervention=${i.id}`} size="sm" variant="outline" className="self-start">Établir un devis</ButtonLink>
            )}
            {manager && !i.invoice && i.phase !== 'cancelled' && (
              <ActionForm action={interventionPurchaseOrderAction} success="toast" className="flex flex-row flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={i.id} />
                <TextField label="N° de bon de commande du client" name="purchaseOrderNumber" defaultValue={i.purchaseOrderNumber ?? ''} maxLength={60} className="min-w-44 flex-1" />
                <SubmitButton size="sm" variant="secondary">Enregistrer</SubmitButton>
              </ActionForm>
            )}
            {manager && <TextField label="Lien de suivi du client" name="url" readOnly defaultValue={i.url} />}
          </Card>

          <Card title="Équipe">
            {i.team.length === 0 && <p className="text-sm text-steel-500">Aucun mécanicien affecté.</p>}
            <ul className="flex flex-col gap-1">
              {i.team.map((m) => (
                <li key={m.userId} className="flex items-center justify-between gap-2">
                  <span>{m.name} <span className="text-sm text-steel-500">{m.role === 'lead' ? '· responsable' : '· renfort'}</span></span>
                  {manager && open && <ActionButton action={unassignAction} fields={{ ...fields, userId: m.userId }} variant="neutral" className="min-h-11">Retirer</ActionButton>}
                </li>
              ))}
            </ul>
            {manager && open && mechanics.length > 0 && (
              <ActionForm action={assignAction} success="toast">
                <input type="hidden" name="id" value={i.id} />
                <SelectField label="Mécanicien" name="userId" required placeholder="Choisir…" options={mechanics.map((m) => ({ value: m.id, label: m.name }))} />
                <SelectField label="Rôle" name="role" defaultValue={i.team.some((m) => m.role === 'lead') ? 'assistant' : 'lead'} options={[{ value: 'lead', label: 'Responsable' }, { value: 'assistant', label: 'Renfort' }]} />
                <SubmitButton size="sm" variant="outline" className="self-start">Affecter</SubmitButton>
              </ActionForm>
            )}
          </Card>

          <Card title="Historique">
            <ol className="flex flex-col gap-2 text-sm">
              {i.history.map(({ h, by }) => (
                <li key={h.id} className="flex flex-col">
                  <span><span className="font-semibold">{PHASES[h.toPhase]}</span> · {formatDateTime(h.createdAt)}{by ? ` · ${by}` : ''}</span>
                  {h.note && <span className="text-steel-700">{h.note}</span>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
