import 'server-only';
import { cookies } from 'next/headers';
import { redirect, RedirectType } from 'next/navigation';

/** Cookie lu (puis effacé) par le Toaster du navigateur à l'arrivée sur la page suivante. */
export const FLASH_COOKIE = 'rsa_flash';

/** Message affiché en notification (toast) sur la PROCHAINE page : à appeler avant une redirection. */
export async function flash(message: string | undefined | null): Promise<void> {
  if (!message) return;
  (await cookies()).set(FLASH_COOKIE, message.slice(0, 300), { path: '/', maxAge: 60, sameSite: 'lax', httpOnly: false });
}

/**
 * Redirige en affichant le message de l'action réussie sur la page d'arrivée. La page du formulaire est
 * remplacée dans l'historique : « Retour » mène alors à la liste, pas au formulaire déjà envoyé.
 */
export async function redirectWithToast(target: string, message: string | undefined | null): Promise<never> {
  await flash(message);
  redirect(target as never, RedirectType.replace);
}
