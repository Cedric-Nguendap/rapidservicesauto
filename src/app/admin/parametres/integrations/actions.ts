'use server';

import { isIntegrationCode, testIntegration, updateIntegration } from '@/modules/integrations';
import { AppError } from '@/platform/errors';
import type { ActionState } from '@/platform/http/action';
import { staffAction } from '../../action';

const codeOf = (form: FormData) => {
  const code = String(form.get('code') ?? '');
  if (!isIntegrationCode(code)) throw new AppError('VALIDATION_FAILED', 'Service inconnu.');
  return code;
};

export async function saveIntegrationAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const code = codeOf(form);
    const values: Record<string, string | boolean | undefined> = {};
    for (const [key, value] of form.entries()) {
      if (key.startsWith('f:') && typeof value === 'string') values[key.slice(2)] = value;
    }
    for (const name of form.getAll('switches').map(String)) values[name] = form.get(`f:${name}`) === 'on';
    await updateIntegration(actor, code, { driver: String(form.get('driver') ?? ''), values });
    return 'Configuration enregistrée. Utilisez « Tester » pour vérifier la connexion.';
  });
}

export async function testIntegrationAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => testIntegration(actor, codeOf(form), { to: String(form.get('to') ?? '').trim() || null }));
}
