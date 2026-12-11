'use server';

import { z } from 'zod';
import { retryNotification, saveTemplate } from '@/modules/notifications';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function saveTemplateAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(
      z.object({ event: f.text(), channel: z.enum(['email', 'sms']), subject: f.optText(200), body: f.text(4000), isActive: f.bool() }),
      form,
    );
    await saveTemplate(actor, input);
    return 'Modèle enregistré.';
  });
}

export async function retryNotificationAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await retryNotification(actor, parseForm(z.object({ id: f.id() }), form).id);
    return 'Notification relancée.';
  });
}
