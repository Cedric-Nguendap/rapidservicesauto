'use server';

import type { Route } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { changeAppointmentStatus, getAppointment } from '@/modules/garage';
import {
  addInterventionNote, addInterventionPhotos, addTask, assignMechanic, changePhase, openIntervention, saveInterventionDetails, setTaskStatus,
  formatMinutes, startTimer, stopTimer, unassignMechanic, type Phase,
} from '@/modules/interventions';
import { can } from '@/platform/rbac';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const idSchema = z.object({ id: f.id() });
const PHASE_VALUES = ['intake', 'diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'done', 'ready', 'released', 'cancelled'] as const;

export async function openInterventionAction(_: ActionState, form: FormData): Promise<ActionState> {
  let target = '';
  const result = await staffAction(async (actor) => {
    const input = parseForm(z.object({
      customerId: f.optId(), contactName: f.optText(120), contactPhone: f.optPhone(), contactEmail: f.optEmail(), customerVehicleId: f.optId(),
      vehicleText: f.optText(160), appointmentId: f.optId(), quoteId: f.optId(), reportedProblem: f.optText(2000), mileageIn: f.optInt(0, 3_000_000),
      estimatedCompletionAt: f.optDateTime(),
    }), form);
    const opened = await openIntervention(actor, input);
    // Le rendez-vous confirmé passe « véhicule arrivé » : le planning reflète la réception.
    if (input.appointmentId && can(actor, 'garage.manage')) {
      const appointment = await getAppointment(actor, input.appointmentId);
      if (appointment?.status === 'confirmed') await changeAppointmentStatus(actor, input.appointmentId, 'checked_in', null);
    }
    target = `/admin/interventions/${opened.id}`;
    return `Intervention ${opened.number} ouverte.`;
  });
  if (target) redirect(target as Route);
  return result;
}

export async function changePhaseAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ to: z.enum(PHASE_VALUES), note: f.optText(500) }), form);
    await changePhase(actor, input.id, input.to as Phase, input.note);
    return 'Étape enregistrée.';
  });
}

export async function saveDetailsAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({
      diagnosis: f.optText(4000), workToDo: f.optText(4000), observations: f.optText(4000), mileageIn: f.optInt(0, 3_000_000),
      estimatedCompletionAt: f.optDateTime(), internalNotes: f.optText(4000),
    }), form);
    await saveInterventionDetails(actor, input.id, input);
    return 'Fiche enregistrée.';
  });
}

export async function assignAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ userId: f.id(), role: z.enum(['lead', 'assistant']) }), form);
    await assignMechanic(actor, input.id, input.userId, input.role);
    return 'Mécanicien affecté.';
  });
}

export async function unassignAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ userId: f.id() }), form);
    await unassignMechanic(actor, input.id, input.userId);
    return 'Affectation retirée.';
  });
}

export async function addTaskAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ description: f.text(300) }), form);
    await addTask(actor, input.id, input.description);
    return 'Tâche ajoutée.';
  });
}

export async function taskStatusAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ taskId: f.id(), status: z.enum(['todo', 'in_progress', 'done', 'cancelled']) }), form);
    await setTaskStatus(actor, input.taskId, input.status);
  });
}

export async function timerAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ timer: z.enum(['start', 'stop']) }), form);
    if (input.timer === 'start') {
      await startTimer(actor, input.id);
      return 'Chronomètre démarré.';
    }
    return `Temps enregistré : ${formatMinutes(await stopTimer(actor, input.id))}.`;
  });
}

export async function addNoteAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ body: f.text(2000), visibility: z.enum(['internal', 'customer']) }), form);
    await addInterventionNote(actor, input.id, input.body, input.visibility);
    return input.visibility === 'customer' ? 'Message visible par le client ajouté.' : 'Note interne ajoutée.';
  });
}

export async function addPhotosAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(idSchema.extend({ phase: z.enum(['before', 'during', 'after', 'diagnosis']), visibleToCustomer: f.bool() }), form);
    const n = await addInterventionPhotos(actor, input.id, form.getAll('photos'), input.phase, input.visibleToCustomer);
    return `${n} photo${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}.`;
  });
}
