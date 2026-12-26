'use client';

import { useState } from 'react';
import { customerContact, CUSTOMER_TYPE_LABELS, type CustomerType } from '@/modules/customers/domain/identity';
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { saveCustomerAction } from './actions';

interface Values {
  id: string; type: CustomerType; name: string; companyName: string | null; taxId: string | null; tradeRegister: string | null;
  email: string | null; phone: string | null; internalNotes: string | null;
}

/**
 * Fiche d'identité d'un client. Particulier : nom et prénom. Professionnel : raison sociale obligatoire,
 * personne à contacter facultative, NIF et RCCM.
 */
export function CustomerForm({ values, readOnly = false, sources }: { values?: Values; readOnly?: boolean; sources?: { value: string; label: string }[] }) {
  const [type, setType] = useState<CustomerType>(values?.type ?? 'individual');
  const pro = type === 'business';
  const contact = values ? (values.type === 'business' ? customerContact(values) ?? '' : values.name) : '';
  return (
    <ActionForm action={saveCustomerAction} success="toast">
      <fieldset disabled={readOnly} className="flex flex-col gap-4">
        {values && <input type="hidden" name="id" value={values.id} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Type de client" name="type" value={type} onChange={(e) => setType(e.target.value as CustomerType)}
            options={Object.entries(CUSTOMER_TYPE_LABELS).map(([value, label]) => ({ value, label }))} />
          {sources && <SelectField label="Origine" name="source" defaultValue="counter" options={sources} />}
          {pro && <TextField label="Raison sociale" name="companyName" defaultValue={values?.companyName ?? ''} required autoComplete="organization" />}
          <TextField key={type} label={pro ? 'Personne à contacter' : 'Nom et prénom'} name="name" defaultValue={contact} required={!pro}
            hint={pro ? 'Facultatif : la personne qui passe les commandes.' : undefined} autoComplete="name" />
          <TextField label="Téléphone" name="phone" type="tel" defaultValue={values?.phone ?? ''} hint="Téléphone ou e-mail obligatoire" />
          <TextField label="E-mail" name="email" type="email" defaultValue={values?.email ?? ''} />
          {pro && <TextField label="NIF" name="taxId" defaultValue={values?.taxId ?? ''} hint="Numéro d’identification fiscale, repris sur les factures." />}
          {pro && <TextField label="RCCM" name="tradeRegister" defaultValue={values?.tradeRegister ?? ''} />}
        </div>
        <TextArea label="Notes internes" name="internalNotes" rows={3} defaultValue={values?.internalNotes ?? ''} hint="Jamais visibles par le client." />
        {!readOnly && <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>}
      </fieldset>
    </ActionForm>
  );
}
