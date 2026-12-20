'use server';

import { z } from 'zod';
import { bindWhatsAppTemplate, editWhatsAppTemplate, setWhatsAppEvent, syncWhatsAppTemplates } from '@/modules/notifications';
import { parseForm, type ActionState } from '@/platform/http/action';
import { saveSettings } from '@/platform/settings/admin';
import { f } from '@/platform/validation';
import { staffAction } from '../../action';

export async function syncTemplatesAction() {
  return staffAction((actor) => syncWhatsAppTemplates(actor));
}

export async function saveChannelAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ enabled: f.bool(), keepSms: f.bool() }), form);
    await saveSettings(actor, { 'notifications.whatsapp_enabled': input.enabled, 'notifications.whatsapp_keep_sms': input.keepSms });
    return input.enabled ? 'WhatsApp est utilisé pour les messages dont le modèle est approuvé.' : 'WhatsApp n’est plus utilisé.';
  });
}

export async function toggleEventAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ event: f.text(), isActive: f.bool() }), form);
    await setWhatsAppEvent(actor, input);
    return input.isActive ? 'Message envoyé par WhatsApp.' : 'Message retiré de WhatsApp.';
  });
}

export async function assignTemplateAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ event: f.text(), withFile: f.bool(), templateId: f.optId(), headerVariable: f.optText(40) }), form);
    await bindWhatsAppTemplate(actor, { ...input, variables: form.getAll('variable').map(String) });
    return 'Modèle associé.';
  });
}

export async function editTemplateAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => editWhatsAppTemplate(actor, parseForm(z.object({ event: f.text(), withFile: f.bool(), text: f.text(1200) }), form)));
}
