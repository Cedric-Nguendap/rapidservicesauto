'use client';

import { useState } from 'react';
import { ActionForm, SelectField, SubmitButton } from '@/ui/form';
import { assignTemplateAction } from './actions';

interface Choice {
  id: string;
  name: string;
  body: string;
  bodyVariables: number;
  headerVariable: boolean;
  usable: string;
}

/** Choix du modèle d'un message, puis de la donnée à placer dans chacune de ses variables numérotées. */
export function AssignForm({ event, withFile, choices, variables, current }: {
  event: string; withFile: boolean; choices: Choice[]; variables: { value: string; label: string }[];
  current: { templateId: string; variables: string[]; headerVariable: string | null } | null;
}) {
  const [id, setId] = useState(current?.templateId ?? '');
  const chosen = choices.find((c) => c.id === id);
  const initial = (i: number) => (id === current?.templateId ? current.variables[i] : undefined) ?? '';
  return (
    <ActionForm action={assignTemplateAction} success="toast">
      <input type="hidden" name="event" value={event} />
      {withFile && <input type="hidden" name="withFile" value="on" />}
      <SelectField label="Modèle utilisé" name="templateId" value={id} onChange={(e) => setId(e.target.value)} placeholder="Aucun (le SMS est envoyé)"
        options={choices.map((c) => ({ value: c.id, label: `${c.name} · ${c.usable}` }))} />
      {chosen && (
        <>
          <p className="rounded-sm bg-steel-50 px-3 py-2 text-sm whitespace-pre-line text-steel-700">{chosen.body}</p>
          <div key={id} className="grid gap-4 sm:grid-cols-2">
            {chosen.headerVariable && <SelectField label="Dans l’en-tête, {{1}} est" name="headerVariable" defaultValue={(id === current?.templateId && current.headerVariable) || ''} options={variables} placeholder="Choisir…" required />}
            {Array.from({ length: chosen.bodyVariables }, (_, i) => (
              <SelectField key={i} label={`{{${i + 1}}} est`} name="variable" defaultValue={initial(i)} options={variables} placeholder="Choisir…" required />
            ))}
          </div>
        </>
      )}
      <SubmitButton size="sm" variant="neutral" className="self-start">Associer</SubmitButton>
    </ActionForm>
  );
}
