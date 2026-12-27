'use server';

import { z } from 'zod';
import { requestBackupNow, saveBackupConfig, testBackupConfig } from '@/modules/backups';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../../action';

const schema = z.object({
  enabled: f.bool(),
  time: z.string().trim(),
  keepDays: f.int(1, 365),
  destination: z.enum(['local', 'gcs'], { error: 'Choix invalide' }),
  bucket: f.optText(222),
  projectId: f.optText(100),
  credentials: f.optText(20_000),
  clearCredentials: f.bool(),
  includeFiles: f.bool(),
  passphrase: f.optText(200),
});

export async function saveBackupConfigAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    await saveBackupConfig(actor, parseForm(schema, form));
    return 'Réglages enregistrés. Utilisez « Tester la configuration » pour vérifier la destination.';
  });
}

export async function requestBackupAction(_: ActionState, _form: FormData) {
  return staffAction((actor) => requestBackupNow(actor));
}

export async function testBackupAction(_: ActionState, _form: FormData) {
  return staffAction((actor) => testBackupConfig(actor));
}
