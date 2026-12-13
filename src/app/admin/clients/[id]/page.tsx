import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AddressForm } from '@/app/_shared/address-form';
import { CustomerVehicleForm } from '@/app/_shared/customer-vehicle-form';
import { CONSENT_LABELS, CUSTOMER_SOURCES, getCustomer } from '@/modules/customers';
import { requireStaff } from '@/modules/identity/session';
import { listMakes } from '@/modules/vehicles';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { Card, Details, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { archiveCustomerAddressAction, archiveCustomerVehicleAction, saveCustomerAddressAction, saveCustomerVehicleAction } from '../actions';
import { CustomerForm } from '../customer-form';

export const metadata: Metadata = { title: 'Fiche client' };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('customers.read');
  const customer = await getCustomer(actor, (await params).id);
  if (!customer) notFound();
  const editable = can(actor, 'customers.manage') || can(actor, 'garage.manage');
  const makes = (await listMakes()).map((m) => ({ value: m.id, label: m.name }));
  const hidden = { customerId: customer.id };
  return (
    <>
      <PageHeader title={customer.name} subtitle={
        <span className="flex flex-wrap items-center gap-2">
          {CUSTOMER_SOURCES[customer.source]}
          {customer.account ? <Pill tone="info">Compte en ligne</Pill> : <Pill>Sans compte</Pill>}
          {customer.anonymizedAt && <Pill tone="danger">Anonymisé</Pill>}
        </span>
      }>
        {can(actor, 'garage.manage') && !customer.anonymizedAt && (
          <ButtonLink href={`/admin/rendez-vous/nouveau?client=${customer.id}` as Route} size="sm" variant="outline">Prendre rendez-vous</ButtonLink>
        )}
        {can(actor, 'quotes.manage') && !customer.anonymizedAt && (
          <ButtonLink href={`/admin/devis/nouveau?client=${customer.id}` as Route} size="sm" variant="outline">Établir un devis</ButtonLink>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <Card title="Identité"><CustomerForm values={customer} readOnly={!editable || !!customer.anonymizedAt} /></Card>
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
          <Card title="Compte en ligne">
            {customer.account
              ? <Details items={[['Identifiant', customer.account.email?.endsWith('.invalid') ? 'Téléphone' : customer.account.email], ['Dernière connexion', formatDateTime(customer.account.lastLoginAt)]]} />
              : <p className="text-sm text-steel-500">Ce client n’a pas de compte. S’il s’inscrit avec le même téléphone vérifié, sa fiche pourra lui être rattachée.</p>}
          </Card>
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
