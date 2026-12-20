'use client';

import { useState, type FormEvent } from 'react';
import { mechanicCanMove, PHASES, type Phase } from '@/modules/interventions/domain/interventions';
import { OFFLINE_PHASES, type OfflineIntervention, type OfflineOperation, type OperationPayload, type OperationType } from '@/modules/offline/domain/operations';
import { Button } from '@/ui/button';
import { Alert, Card, Details, EmptyState, Pill } from '@/ui/display';
import { CheckboxField, TextArea } from '@/ui/form';
import type { Submit } from './offline-app';

/** Interventions ouvertes : étapes simples, tâches et notes internes. Le reste demande une connexion. */
export function WorkshopTab({ interventions, waiting, submit }: { interventions: OfflineIntervention[]; waiting: OfflineOperation[]; submit: Submit }) {
  const [openId, setOpenId] = useState<string | null>(null);
  if (!interventions.length) return <EmptyState title="Aucune intervention ouverte">Les interventions affectées pendant la coupure apparaîtront au retour de la connexion.</EmptyState>;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      {interventions.map((i) => (
        <Card key={i.id} title={i.number} action={<Pill tone="info">{PHASES[i.phase as Phase] ?? i.phase}</Pill>}>
          <p><strong>{i.vehicleText ?? 'Véhicule non précisé'}</strong> · {i.contactName}</p>
          {i.reportedProblem && <p className="text-sm text-steel-700">{i.reportedProblem}</p>}
          {openId === i.id
            ? <Sheet intervention={i} notes={waiting.filter((o) => o.type === 'intervention.note' && o.payload.interventionId === i.id)} submit={submit} />
            : <Button variant="outline" size="sm" className="self-start" onClick={() => setOpenId(i.id)}>Ouvrir la fiche</Button>}
        </Card>
      ))}
    </div>
  );
}

function Sheet({ intervention, notes, submit }: { intervention: OfflineIntervention; notes: OfflineOperation[]; submit: Submit }) {
  const [failed, setFailed] = useState(false);
  const target = { interventionId: intervention.id, number: intervention.number };
  const steps = OFFLINE_PHASES.filter((to) => mechanicCanMove(intervention.phase as Phase, to));
  const save = async <T extends OperationType>(type: T, payload: OperationPayload<T>) => {
    try {
      await submit(type, payload);
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  const addNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body')).trim();
    if (body && await save('intervention.note', { ...target, body })) form.reset();
  };
  return (
    <div className="flex flex-col gap-4 border-t border-steel-200 pt-4">
      {failed && <Alert tone="danger">Saisie NON enregistrée : l’appareil n’a pas pu l’écrire. Réessayez.</Alert>}
      <Details items={[['Diagnostic', intervention.diagnosis], ['Travaux à faire', intervention.workToDo]]} />
      {intervention.tasks.length > 0 && (
        <fieldset className="flex flex-col"><legend className="text-sm font-semibold">Tâches</legend>
          {intervention.tasks.filter((t) => t.status !== 'cancelled').map((t) => (
            <CheckboxField key={t.id} name={t.id} label={t.description} checked={t.status === 'done'}
              onChange={(e) => void save('intervention.task', { ...target, taskId: t.id, description: t.description, status: e.target.checked ? 'done' : 'todo' })} />
          ))}
        </fieldset>
      )}
      {steps.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {steps.map((to) => <Button key={to} variant="secondary" size="sm" onClick={() => void save('intervention.phase', { ...target, to })}>{PHASES[to]}</Button>)}
        </div>
      )}
      {notes.map((n) => n.type === 'intervention.note' && <p key={n.id} className="rounded-sm bg-yellow-50 p-3 text-sm whitespace-pre-line">{n.payload.body}</p>)}
      <form onSubmit={addNote} className="flex flex-col gap-3">
        <TextArea label="Note interne" name="body" rows={3} maxLength={1900} required />
        <Button type="submit" variant="outline" size="sm" className="self-start">Ajouter la note</Button>
      </form>
    </div>
  );
}
