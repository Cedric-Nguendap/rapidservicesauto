'use server';

import { z } from 'zod';
import { moderateReview } from '@/modules/engagement';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

export async function moderateReviewAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, decision, reason } = parseForm(z.object({ id: f.id(), decision: z.enum(['approved', 'rejected']), reason: f.optText(500) }), form);
    await moderateReview(actor, id, decision, reason);
    return decision === 'approved' ? 'Avis publié.' : 'Avis refusé : le motif est visible par le client.';
  });
}
