'use client';

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { IntegrationDefinition, IntegrationView } from '@/modules/integrations';
import { cn } from '@/ui/cn';
import { ActionForm, SelectField, SubmitButton, SwitchField, TextArea, TextField } from '@/ui/form';
import { saveIntegrationAction, testIntegrationAction } from './actions';

interface Props {
  definition: IntegrationDefinition;
  view: IntegrationView;
  editable: boolean;
  /** Informations à afficher sous le pilote choisi (ex. adresse de rappel PawaPay). */
  notes?: Partial<Record<string, string>>;
}

const TEST_TARGET: Partial<Record<string, { label: string; placeholder: string; type: string }>> = {
  email: { label: 'Adresse qui recevra l’e-mail de test', placeholder: 'vous@rapideservicesauto.com', type: 'email' },
  sms: { label: 'Numéro qui recevra le SMS de test', placeholder: '+241XXXXXXXX', type: 'tel' },
};

/** Configuration d'un service : choix du fournisseur, champs, enregistrement puis test. */
export function IntegrationCard({ definition, view, editable, notes }: Props) {
  const [driver, setDriver] = useState(view.driver);
  const current = definition.drivers.find((d) => d.code === driver) ?? definition.drivers[0]!;
  const target = TEST_TARGET[definition.code];

  return (
    <div className="flex flex-col gap-5">
      <ActionForm action={saveIntegrationAction} success="toast">
        <input type="hidden" name="code" value={definition.code} />
        <input type="hidden" name="driver" value={driver} />
        <fieldset className="flex flex-col gap-2" disabled={!editable}>
          <legend className="mb-2 text-sm font-semibold text-steel-900">Fournisseur</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {definition.drivers.map((d) => (
              <button key={d.code} type="button" role="radio" aria-checked={driver === d.code} onClick={() => setDriver(d.code)}
                className={cn('min-h-11 rounded-sm border px-4 text-sm font-semibold transition-colors',
                  driver === d.code ? 'border-blue-600 bg-blue-600 text-white' : 'border-steel-300 bg-white text-steel-900 hover:bg-steel-50')}>
                {d.label}
              </button>
            ))}
          </div>
          <p className="text-sm text-steel-600">{current.description}</p>
          {notes?.[current.code] && <p className="rounded-sm bg-blue-50 px-3 py-2 text-sm text-blue-900">{notes[current.code]}</p>}
        </fieldset>

        {current.fields.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {current.fields.map((field) => {
              const name = `f:${field.name}`;
              const stored = view.storedSecrets.includes(field.name);
              const value = view.settings[field.name];
              const common = { name, label: field.label, hint: field.hint, disabled: !editable, required: field.required };
              switch (field.type) {
                case 'switch':
                  return (
                    <div key={field.name} className="sm:col-span-2">
                      <input type="hidden" name="switches" value={field.name} />
                      <SwitchField {...common} defaultChecked={value === true} />
                    </div>
                  );
                case 'select':
                  return <SelectField key={field.name} {...common} defaultValue={String(value ?? field.options?.[0]?.value ?? '')} options={field.options} />;
                case 'secret':
                case 'secret-textarea': {
                  const label = <span className="inline-flex items-center gap-2">{field.label}{stored && <StoredBadge />}</span>;
                  return field.type === 'secret'
                    ? <TextField key={field.name} {...common} label={label} type="password" autoComplete="new-password" placeholder={stored ? '•••••••• (enregistré)' : field.placeholder} />
                    : <TextArea key={field.name} {...common} label={label} rows={5} className="sm:col-span-2" spellCheck={false} placeholder={stored ? 'Clé enregistrée — coller une nouvelle clé pour la remplacer' : '{ "type": "service_account", … }'} />;
                }
                default:
                  return <TextField key={field.name} {...common} type={field.type === 'number' ? 'number' : 'text'} defaultValue={value === undefined ? '' : String(value)} placeholder={field.placeholder} />;
              }
            })}
          </div>
        )}
        {editable && <SubmitButton size="sm" className="self-start" pendingLabel="Enregistrement…">Enregistrer</SubmitButton>}
      </ActionForm>

      {editable && driver === view.driver && driver !== 'off' && (
        <ActionForm action={testIntegrationAction} success="toast" className="border-t border-steel-100 pt-4">
          <input type="hidden" name="code" value={definition.code} />
          {target && <TextField name="to" label={target.label} type={target.type} placeholder={target.placeholder} />}
          <SubmitButton size="sm" variant="neutral" className="self-start" pendingLabel="Test en cours…">Tester la configuration enregistrée</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}

function StoredBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-success-50 px-2 py-0.5 text-xs font-semibold text-success-700">
      <KeyRound size={12} aria-hidden="true" />Enregistré
    </span>
  );
}
