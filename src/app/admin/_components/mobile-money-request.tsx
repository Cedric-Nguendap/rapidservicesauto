import { listOperators, predictOperator, toMsisdn } from '@/modules/payments';
import type { ActionState } from '@/platform/http/action';
import { ActionForm, SelectField, SubmitButton, TextField } from '@/ui/form';

/**
 * Demande de paiement Mobile Money (pawaPay) envoyée par le personnel au téléphone du client : tout le reste à
 * payer ou un acompte. Le client valide avec son code secret ; le reçu est émis à la confirmation.
 */
export async function MobileMoneyRequest({ action, fields, phone, due }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  phone: string | null;
  due: bigint;
}) {
  const operators = await listOperators().catch(() => []);
  if (!operators.length) return <p className="text-sm text-steel-500">Mobile Money momentanément indisponible : réessayez plus tard ou encaissez au comptoir.</p>;
  const msisdn = phone ? toMsisdn(phone) : null;
  const predicted = msisdn ? await predictOperator(msisdn).catch(() => null) : null;
  return (
    <details className="border-t border-steel-200 pt-3">
      <summary className="cursor-pointer text-sm font-semibold text-blue-600">Demander un paiement Mobile Money</summary>
      <ActionForm action={action} success="toast" className="flex flex-col gap-3 pt-3">
        {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <TextField label="Numéro Mobile Money du client" name="phone" type="tel" autoComplete="off" defaultValue={msisdn ? `+${msisdn}` : phone ?? ''} required />
        <div className="grid grid-cols-2 gap-3">
          <SelectField label="Opérateur" name="operator" defaultValue={predicted ?? operators[0]!.code} options={operators.map((o) => ({ value: o.code, label: o.name }))} />
          <TextField label="Montant demandé (FCFA)" name="amount" inputMode="numeric" defaultValue={due.toString()} />
        </div>
        <p className="text-xs text-steel-500">Un montant inférieur au reste demande un acompte. Le client valide sur son téléphone avec son code secret ; le reçu est émis dès la confirmation.</p>
        <SubmitButton size="sm" variant="secondary" className="self-start" pendingLabel="Envoi…">Envoyer la demande</SubmitButton>
      </ActionForm>
    </details>
  );
}
