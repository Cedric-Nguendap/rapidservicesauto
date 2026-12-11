import 'server-only';
import { revalidatePath } from 'next/cache';
import { getActor } from '@/modules/identity/session';
import { runAction, type ActionState } from '@/platform/http/action';
import type { Actor } from '@/platform/rbac';

/** Enveloppe commune des actions du back-office : auteur courant, erreurs lisibles, rafraîchissement. */
export function staffAction(fn: (actor: Actor) => Promise<ActionState | string | void>): Promise<ActionState> {
  return runAction(async () => {
    const result = await fn(await getActor());
    revalidatePath('/admin', 'layout');
    return result;
  });
}
