'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { MARKETING_CHANNELS, unsubscribe } from '@/modules/customers';
import { AppError } from '@/platform/errors';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f } from '@/platform/validation';

const schema = z.object({ c: f.id(), canal: z.enum(MARKETING_CHANNELS), t: f.text(60) });

export async function unsubscribeAction(_: ActionState, form: FormData): Promise<ActionState> {
  let target = '';
  const result = await runAction(async () => {
    await enforceRateLimit(`unsubscribe:${await clientIp()}`, 30, 3600);
    const input = parseForm(schema, form);
    if (!(await unsubscribe(input.c, input.canal, input.t))) throw new AppError('NOT_FOUND', 'Ce lien de désabonnement n’est pas valide.');
    target = `/desabonnement?fait=${input.canal}`;
    return 'Désabonnement enregistré.';
  });
  if (target) redirect(target as never);
  return result;
}
