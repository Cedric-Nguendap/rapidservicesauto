import type { PoStatus } from '@/modules/purchasing';
import { ActionForm, CheckboxField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { saveSupplierAction } from './actions';

export const PURCHASING_TABS = [
  { href: '/admin/fournisseurs', label: 'Fournisseurs' },
  { href: '/admin/achats', label: 'Bons de commande' },
  { href: '/admin/achats/reappro', label: 'À réapprovisionner' },
];

export const PO_TONES: Record<PoStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral', sent: 'info', partially_received: 'warning', received: 'success', cancelled: 'neutral',
};

type SupplierValues = {
  id: string; code: string; name: string; contactName: string | null; phone: string | null; email: string | null; address: string | null;
  taxId: string | null; paymentTerms: string | null; leadTimeDays: number | null; notes: string | null; isActive: boolean;
};

/** Création et modification d'un fournisseur. */
export function SupplierForm({ values, readOnly = false }: { values?: SupplierValues; readOnly?: boolean }) {
  return (
    <ActionForm action={saveSupplierAction} success="toast" className="flex flex-col gap-4">
      {values && <input type="hidden" name="id" value={values.id} />}
      <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nom" name="name" defaultValue={values?.name} required maxLength={160} />
        <TextField label="Code" name="code" defaultValue={values?.code} required maxLength={30} hint="Court et unique, par ex. TOTAL-LBV." />
        <TextField label="Contact" name="contactName" defaultValue={values?.contactName ?? ''} />
        <TextField label="Téléphone" name="phone" type="tel" defaultValue={values?.phone ?? ''} />
        <TextField label="E-mail" name="email" type="email" defaultValue={values?.email ?? ''} />
        <TextField label="NIF" name="taxId" defaultValue={values?.taxId ?? ''} />
        <TextField label="Conditions de paiement" name="paymentTerms" defaultValue={values?.paymentTerms ?? ''} hint="Par ex. 30 jours fin de mois." />
        <TextField label="Délai de livraison (jours)" name="leadTimeDays" type="number" min={0} max={365} defaultValue={values?.leadTimeDays ?? ''} />
        <TextArea label="Adresse" name="address" rows={2} defaultValue={values?.address ?? ''} className="sm:col-span-2" />
        <TextArea label="Notes internes" name="notes" rows={3} defaultValue={values?.notes ?? ''} className="sm:col-span-2" />
        <CheckboxField label="Fournisseur actif" name="isActive" defaultChecked={values?.isActive ?? true} hint="Un fournisseur inactif n’apparaît plus pour les nouveaux bons de commande." />
      </fieldset>
      {!readOnly && <SubmitButton className="self-start">{values ? 'Enregistrer' : 'Créer le fournisseur'}</SubmitButton>}
    </ActionForm>
  );
}
