import type { FormAction } from '@/ui/form';
import { ActionForm, CheckboxField, SubmitButton, TextArea, TextField } from '@/ui/form';

export interface AddressValues {
  id: string; label: string | null; recipientName: string; phone: string; city: string; district: string | null; landmark: string | null;
  street: string | null; additionalInfo: string | null; isDefault: boolean;
}

/** Adresse de livraison : quartier et repère d'abord, comme on indique une adresse au Gabon. */
export function AddressForm({ action, values, hidden = {}, defaults }: {
  action: FormAction; values?: AddressValues | null; hidden?: Record<string, string>; defaults?: { recipientName?: string; phone?: string };
}) {
  return (
    <ActionForm key={values?.id ?? 'nouvelle'} action={action} success="toast" resetOnSuccess={!values}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {values && <input type="hidden" name="id" value={values.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nom du destinataire" name="recipientName" autoComplete="name" defaultValue={values?.recipientName ?? defaults?.recipientName} required />
        <TextField label="Téléphone du destinataire" name="phone" type="tel" autoComplete="tel" defaultValue={values?.phone ?? defaults?.phone} required />
        <TextField label="Ville" name="city" autoComplete="address-level2" defaultValue={values?.city ?? 'Libreville'} required />
        <TextField label="Quartier" name="district" defaultValue={values?.district ?? ''} />
      </div>
      <TextField label="Repère" name="landmark" defaultValue={values?.landmark ?? ''} placeholder="Ex. face à la pharmacie, portail bleu" hint="Quartier, repère ou rue : au moins un des trois." />
      <TextField label="Rue" name="street" autoComplete="street-address" defaultValue={values?.street ?? ''} />
      <TextArea label="Indications pour le livreur" name="additionalInfo" rows={2} defaultValue={values?.additionalInfo ?? ''} />
      <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
        <TextField label="Nom de l’adresse" name="label" defaultValue={values?.label ?? ''} placeholder="Maison, bureau…" />
        <CheckboxField label="Adresse par défaut" name="isDefault" defaultChecked={values?.isDefault ?? false} />
      </div>
      <SubmitButton size="sm" className="self-start">Enregistrer l’adresse</SubmitButton>
    </ActionForm>
  );
}
