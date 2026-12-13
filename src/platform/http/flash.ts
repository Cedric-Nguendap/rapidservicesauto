import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

/** Cookie lu (puis effacé) par le Toaster du navigateur à l'arrivée sur la page suivante. */
export const FLASH_COOKIE = 'rsa_flash';

/** Message affiché en notification (toast) sur la PROCHAINE page : à appeler avant une redirection. */
export async function flash(message: string | undefined | null): Promise<void> {
  if (!message) return;
  (await cookies()).set(FLASH_COOKIE, message.slice(0, 300), { path: '/', maxAge: 60, sameSite: 'lax', httpOnly: false });
}

/** Redirige en affichant le message de l'action réussie sur la page d'arrivée. */
export async function redirectWithToast(target: string, message: string | undefined | null): Promise<never> {
  await flash(message);
  redirect(target as never);
}
