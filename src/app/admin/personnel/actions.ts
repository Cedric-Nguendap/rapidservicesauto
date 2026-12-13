'use server';

import { z } from 'zod';
import { inviteStaff, resendInvitation, resetStaffTwoFactor, updateRolePermissions, updateStaff } from '@/modules/identity';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

const ids = z.array(z.uuid()).default([]);

export async function inviteStaffAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ name: f.text(120), email: f.email(), phone: f.optPhone(), jobTitle: f.optText(120), roleIds: ids }), form);
    await inviteStaff(actor, input);
    await redirectWithToast('/admin/personnel', `Invitation envoyée à ${input.name}.`);
  });
}

export async function updateStaffAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, ...input } = parseForm(
      z.object({ id: f.id(), name: f.text(120), phone: f.optPhone(), jobTitle: f.optText(120), roleIds: ids, suspended: f.bool() }),
      form,
    );
    await updateStaff(actor, id, input);
    return 'Modifications enregistrées.';
  });
}

const onlyId = z.object({ id: f.id() });

export async function resendInvitationAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await resendInvitation(actor, parseForm(onlyId, form).id);
    return 'Invitation renvoyée.';
  });
}

export async function resetTwoFactorAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await resetStaffTwoFactor(actor, parseForm(onlyId, form).id);
    return 'Double authentification réinitialisée.';
  });
}

export async function updateRoleAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ id: f.id(), permissions: z.array(z.string()).default([]) }), form);
    await updateRolePermissions(actor, input.id, input.permissions);
    return 'Droits enregistrés.';
  });
}
