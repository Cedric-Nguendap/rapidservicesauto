'use server';

import { z } from 'zod';
import { resetAllTwoFactor, setTwoFactorEnabled } from '@/modules/identity';
import { parseForm, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { staffAction } from '../../action';

export async function setTwoFactorAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const enabled = parseForm(z.object({ enabled: z.enum(['true', 'false']) }), form).enabled === 'true';
    await setTwoFactorEnabled(actor, enabled);
    return enabled ? 'Double authentification activée.' : 'Double authentification désactivée pour tous les comptes.';
  });
}

export async function resetAllTwoFactorAction() {
  return staffAction(async (actor) => {
    await resetAllTwoFactor(actor);
    // La session de l'auteur vient d'être fermée elle aussi.
    await redirectWithToast('/connexion?suite=/admin', 'Double authentification réinitialisée. Tous les appareils ont été déconnectés.');
  });
}
