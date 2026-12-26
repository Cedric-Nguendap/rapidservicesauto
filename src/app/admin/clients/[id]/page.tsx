import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AddressForm } from '@/app/_shared/address-form';
import { CustomerVehicleForm } from '@/app/_shared/customer-vehicle-form';
import { customerDebts } from '@/modules/billing';
import { CONSENT_LABELS, CUSTOMER_SOURCES, getCustomer } from '@/modules/customers';
import { customerContact, customerLabel, CUSTOMER_TYPE_LABELS } from '@/modules/customers/domain/identity';
import { LOYALTY_TYPE_LABELS, loyaltySummary } from '@/modules/engagement';
import { requireStaff } from '@/modules/identity/session';
import { creditStatus, DEFAULT_PAYMENT_TERMS_DAYS } from '@/modules/sales';
import { listMakes } from '@/modules/vehicles';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, Card, Details, fcfa, formatDate, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SubmitButton, TextField } from '@/ui/form';
import {
  adjustLoyaltyAction, archiveCustomerAddressAction, deleteCustomerAction, archiveCustomerVehicleAction, saveCustomerAddressAction, saveCustomerCreditAction, saveCustomerVehicleAction,
} from '../actions';
import { CustomerForm } from '../customer-form';
import { HistoryCard, isHistorySection } from './history-card';
import { customerHistory, isHistoryFilter } from '@/modules/reporting';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Fiche client' };

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ historique?: string; paiement?: string }> }) {
  const actor = await requireStaff('customers.read');
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const customer = await getCustomer(actor, id);
  if (!customer) notFound();
  const editable = can(actor, 'customers.manage') || can(actor, 'garage.manage');
  const seesMoney = can(actor, 'invoices.read');
  const [makeList, loyalty, debts, credit, history] = await Promise.all([
    listMakes(), loyaltySummary(customer.id, 10), seesMoney ? customerDebts(customer.id) : null, seesMoney ? creditStatus(customer.id) : null,
    customerHistory(actor, customer.id),
  ]);
  const grantsCredit = can(actor, 'payments.manage') && !customer.anonymizedAt;
  const makes = makeList.map((m) => ({ value: m.id, label: m.name }));
  const hidden = { customerId: customer.id };
  return (
    <>
      <Breadcrumbs items={[{ label: 'Clients', href: '/admin/clients' }, { label: customerLabel(customer) }]} />
      <PageHeader title={customerLabel(customer)} subtitle={
        <span className="flex flex-wrap items-center gap-2">
          {customer.type === 'business' && <Pill tone="info">{CUSTOMER_TYPE_LABELS.business}</Pill>}
          {customerContact(customer) && <span>Contact : {customerContact(customer)} ·</span>}
          {CUSTOMER_SOURCES[customer.source]}
          {customer.account ? <Pill tone="info">Compte en ligne</Pill> : <Pill>Sans compte</Pill>}
          {customer.anonymizedAt && <Pill tone="danger">Anonymisé</Pill>}
          {debts && debts.total > 0n && <Pill tone={debts.overdue > 0n ? 'danger' : 'warning'}>Doit {fcfa(debts.total)}</Pill>}
        </span>
      }>
        {can(actor, 'garage.manage') && !customer.anonymizedAt && (
          <ButtonLink href={`/admin/rendez-vous/nouveau?client=${customer.id}` as Route} size="sm" variant="outline">Prendre rendez-vous</ButtonLink>
        )}
        {can(actor, 'quotes.manage') && !customer.anonymizedAt && (
          <ButtonLink href={`/admin/devis/nouveau?client=${customer.id}` as Route} size="sm" variant="outline">Établir un devis</ButtonLink>
        )}
        {can(actor, 'customers.manage') && !customer.anonymizedAt && (
          <ActionButton action={deleteCustomerAction} fields={{ id: customer.id }} variant="danger"
            confirm={`Supprimer le client « ${customerLabel(customer)} » ? S’il a des commandes, rendez-vous ou factures, ses données personnelles seront effacées (anonymisation) et l’historique conservé. Action irréversible.`}>
            Supprimer
          </ActionButton>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <Card title="Identité"><CustomerForm values={customer} readOnly={!editable || !!customer.anonymizedAt} /></Card>
          <HistoryCard customerId={customer.id} history={history} section={isHistorySection(query.historique) ? query.historique : 'interventions'}
            filter={isHistoryFilter(query.paiement) ? query.paiement : 'tout'} links={{ interventions: can(actor, 'interventions.manage'), orders: can(actor, 'orders.read') }} />
          <Card title={`Véhicules (${customer.vehicles.length})`}>
            <ul className="flex flex-col divide-y divide-steel-100">
              {customer.vehicles.map((v) => (
                <li key={v.id} className="flex flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><strong>{v.label}</strong>{v.registrationPlate && <span className="ml-2 font-mono text-sm">{v.registrationPlate}</span>}{v.vin && <span className="ml-2 font-mono text-xs text-steel-500">VIN {v.vin}</span>}</span>
                    <Link href={`/admin/clients/${customer.id}/vehicules/${v.id}` as Route} className="text-sm">Historique</Link>
                    {editable && <ActionButton action={archiveCustomerVehicleAction} fields={{ ...hidden, id: v.id }} confirm="Retirer ce véhicule ?">Retirer</ActionButton>}
                  </div>
                  {editable && (
                    <details><summary className="cursor-pointer text-sm text-blue-600">Modifier</summary>
                      <div className="pt-3"><CustomerVehicleForm action={saveCustomerVehicleAction} makes={makes} values={v} hidden={hidden} /></div>
                    </details>
                  )}
                </li>
              ))}
              {!customer.vehicles.length && <li className="py-2 text-sm text-steel-500">Aucun véhicule.</li>}
            </ul>
            {editable && (
              <details className="border-t border-steel-100 pt-3"><summary className="cursor-pointer font-semibold text-blue-600">Ajouter un véhicule</summary>
                <div className="pt-3"><CustomerVehicleForm action={saveCustomerVehicleAction} makes={makes} hidden={hidden} /></div>
              </details>
            )}
          </Card>
          <Card title={`Adresses (${customer.addresses.length})`}>
            <ul className="flex flex-col divide-y divide-steel-100">
              {customer.addresses.map((a) => (
                <li key={a.id} className="flex flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
                    <address className="not-italic">
                      <strong>{a.label ?? 'Adresse'}</strong>{a.isDefault && <Pill tone="info">Par défaut</Pill>}<br />
                      {a.recipientName} · {a.phone}<br />{[a.street, a.district, a.city].filter(Boolean).join(', ')}{a.landmark && ` · ${a.landmark}`}
                    </address>
                    {editable && <ActionButton action={archiveCustomerAddressAction} fields={{ ...hidden, id: a.id }} confirm="Supprimer cette adresse ?">Supprimer</ActionButton>}
                  </div>
                  {editable && (
                    <details><summary className="cursor-pointer text-sm text-blue-600">Modifier</summary>
                      <div className="pt-3"><AddressForm action={saveCustomerAddressAction} values={a} hidden={hidden} /></div>
                    </details>
                  )}
                </li>
              ))}
              {!customer.addresses.length && <li className="py-2 text-sm text-steel-500">Aucune adresse.</li>}
            </ul>
            {editable && (
              <details className="border-t border-steel-100 pt-3"><summary className="cursor-pointer font-semibold text-blue-600">Ajouter une adresse</summary>
                <div className="pt-3"><AddressForm action={saveCustomerAddressAction} hidden={hidden} defaults={{ recipientName: customer.name, phone: customer.phone ?? undefined }} /></div>
              </details>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-5">
          {debts && (
            <Card title="Dettes" action={<span className={`font-display text-2xl font-bold tabular-nums ${debts.total > 0n ? 'text-danger-700' : 'text-success-700'}`}>{fcfa(debts.total)}</span>}>
              {debts.invoices.length === 0 ? <p className="text-sm text-steel-500">Aucune facture en attente de règlement.</p> : (
                <ul className="flex flex-col divide-y divide-steel-100 text-sm">
                  {debts.invoices.map((d) => (
                    <li key={d.id} className="flex flex-col gap-0.5 py-2">
                      <span className="flex justify-between gap-2">
                        {d.interventionId && can(actor, 'interventions.manage') ? <Link href={`/admin/interventions/${d.interventionId}` as Route} className="font-mono font-semibold">{d.number}</Link>
                          : d.orderId && can(actor, 'orders.read') ? <Link href={`/admin/commandes/${d.orderId}` as Route} className="font-mono font-semibold">{d.number}</Link>
                          : <span className="font-mono font-semibold">{d.number}</span>}
                        <span className="font-semibold tabular-nums">{fcfa(d.due)}</span>
                      </span>
                      <span className="text-steel-700">
                        Facture du {formatDate(d.issuedAt)} · total {fcfa(d.grandTotal)}
                        {d.dueDate && <> · échéance {formatDate(new Date(`${d.dueDate}T12:00:00Z`))}</>}
                        {d.overdue && <> · <strong className="text-danger-700">en retard</strong></>}
                      </span>
                      {d.note && <span className="text-steel-500">{d.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {credit && (credit.terms.allowed || grantsCredit || credit.exposure > 0n) && (
            <Card title="Paiement différé" action={credit.terms.allowed ? <Pill tone="info">Autorisé</Pill> : <Pill>Non autorisé</Pill>}>
              <Details items={[
                ['Encours', <span key="e" className="font-semibold tabular-nums">{fcfa(credit.exposure)}</span>],
                ['Plafond', credit.terms.limit === null ? 'Sans plafond' : fcfa(credit.terms.limit)],
                ...(credit.available !== null ? [['Disponible', fcfa(credit.available)] as [string, string]] : []),
                ['Délai de paiement', `${credit.terms.termsDays ?? DEFAULT_PAYMENT_TERMS_DAYS} jours${credit.terms.termsDays === null ? ' (par défaut)' : ''}`],
              ]} />
              <p className="text-xs text-steel-500">Encours : factures non réglées et commandes « sur compte » pas encore remises. Une vente à crédit est facturée à la remise, avec une échéance au délai de paiement.</p>
              {grantsCredit && (
                <ActionForm action={saveCustomerCreditAction} success="toast" className="flex flex-col gap-3 border-t border-steel-200 pt-3">
                  <input type="hidden" name="customerId" value={customer.id} />
                  <CheckboxField name="allowed" label="Autoriser le paiement différé (vente à crédit)" defaultChecked={credit.terms.allowed} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField label="Plafond d’encours (FCFA)" name="limit" inputMode="numeric" defaultValue={credit.terms.limit?.toString() ?? ''} hint="Vide : sans plafond." />
                    <TextField label="Délai de paiement (jours)" name="termsDays" type="number" min={1} max={365} defaultValue={credit.terms.termsDays ?? ''} hint={`Vide : ${DEFAULT_PAYMENT_TERMS_DAYS} jours.`} />
                  </div>
                  <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
                </ActionForm>
              )}
            </Card>
          )}
          <Card title="Compte en ligne">
            {customer.account
              ? <Details items={[['Identifiant', customer.account.email?.endsWith('.invalid') ? 'Téléphone' : customer.account.email], ['Dernière connexion', formatDateTime(customer.account.lastLoginAt)]]} />
              : <p className="text-sm text-steel-500">Ce client n’a pas de compte. S’il s’inscrit avec le même téléphone vérifié, sa fiche pourra lui être rattachée.</p>}
          </Card>
          {(loyalty.rules || loyalty.history.length > 0) && (
            <Card title="Fidélité" action={<span className="font-display text-2xl font-bold tabular-nums">{formatNumber(loyalty.balance)} pts</span>}>
              {!loyalty.rules && <p className="text-sm text-steel-500">Programme désactivé : le solde est conservé.</p>}
              {loyalty.history.length > 0 ? (
                <ul className="flex flex-col divide-y divide-steel-100 text-sm">
                  {loyalty.history.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 py-2">
                      <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{h.label}</span><span className="text-xs text-steel-500">{LOYALTY_TYPE_LABELS[h.type]} · {formatDateTime(h.createdAt)}</span></span>
                      <span className="flex-none font-semibold tabular-nums">{h.points > 0 ? '+' : '−'}{Math.abs(h.points)}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-steel-500">Aucun mouvement.</p>}
              {can(actor, 'customers.manage') && !customer.anonymizedAt && (
                <details className="border-t border-steel-100 pt-3"><summary className="cursor-pointer font-semibold text-blue-600">Ajuster le solde</summary>
                  <ActionForm action={adjustLoyaltyAction} success="toast" resetOnSuccess className="pt-3">
                    <input type="hidden" name="customerId" value={customer.id} />
                    <TextField label="Points (négatif pour retirer)" name="points" type="number" step={1} required />
                    <TextField label="Motif" name="reason" required hint="Visible par le client dans son historique." />
                    <SubmitButton variant="secondary" className="self-start">Enregistrer</SubmitButton>
                  </ActionForm>
                </details>
              )}
            </Card>
          )}
          <Card title="Consentements">
            {customer.consents.length
              ? <Details items={customer.consents.map((c) => [CONSENT_LABELS[c.purpose], <span key={c.purpose}>{c.granted ? 'Accordé' : 'Refusé'} <span className="text-xs font-normal text-steel-500">· {formatDateTime(c.recordedAt)}</span></span>])} />
              : <p className="text-sm text-steel-500">Aucun consentement enregistré.</p>}
          </Card>
        </div>
      </div>
    </>
  );
}
