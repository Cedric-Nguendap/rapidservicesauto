'use server';

import { z } from 'zod';
import {
  changeAppointmentStatus, confirmAppointment, createStaffAppointment, proposeAppointment, saveAppointmentNotes,
} from '@/modules/garage';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function confirmAppointmentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, resourceId } = parseForm(z.object({ id: f.id(), resourceId: f.optId() }), form);
    await confirmAppointment(actor, id, resourceId);
    return 'Rendez-vous confirmé : le client est prévenu.';
  });
}

export async function proposeAppointmentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, startsAt, note } = parseForm(z.object({ id: f.id(), startsAt: f.dateTime(), note: f.optText(300) }), form);
    await proposeAppointment(actor, id, startsAt, note);
    return 'Nouvel horaire proposé au client.';
  });
}

const STATUS_MESSAGES = {
  refused: 'Demande refusée : le client est prévenu.',
  cancelled: 'Rendez-vous annulé : le client est prévenu.',
  checked_in: 'Arrivée du véhicule enregistrée.',
  completed: 'Rendez-vous terminé.',
  no_show: 'Absence enregistrée.',
} as const;

export async function changeAppointmentStatusAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, to, reason } = parseForm(z.object({
      id: f.id(), to: z.enum(['refused', 'cancelled', 'checked_in', 'completed', 'no_show']), reason: f.optText(300),
    }), form);
    await changeAppointmentStatus(actor, id, to, reason);
    return STATUS_MESSAGES[to];
  });
}

export async function saveAppointmentNotesAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, internalNotes } = parseForm(z.object({ id: f.id(), internalNotes: f.optText(2000) }), form);
    await saveAppointmentNotes(actor, id, internalNotes);
    return 'Notes enregistrées.';
  });
}

export async function createStaffAppointmentAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      customerId: f.optId(), contactName: f.text(120), contactPhone: f.phone(), contactEmail: f.optEmail(), vehicleText: f.optText(160),
      serviceIds: z.array(z.uuid()).min(1, 'Choisissez au moins une prestation'), startsAt: f.dateTime(), resourceId: f.optId(),
      problemDescription: f.optText(2000), internalNotes: f.optText(2000), source: z.enum(['phone', 'counter']),
    }), form);
    const id = await createStaffAppointment(actor, input);
    await redirectWithToast(`/admin/rendez-vous/${id}`, 'Rendez-vous enregistré.');
  });
}
