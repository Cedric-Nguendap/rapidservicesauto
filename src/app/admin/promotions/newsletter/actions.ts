'use server';

import { z } from 'zod';
import { NEWSLETTER_LIMITS, sendNewsletter } from '@/modules/engagement';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../../action';

export async function sendNewsletterAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({ subject: f.text(NEWSLETTER_LIMITS.subject), message: f.text(NEWSLETTER_LIMITS.message) }), form);
    await sendNewsletter(actor, input);
    return 'Newsletter programmée : l’envoi se fait en arrière-plan.';
  });
}
