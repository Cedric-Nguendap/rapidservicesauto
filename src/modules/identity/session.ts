import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AppError } from '@/platform/errors';
import { can, guestActor, type Actor, type Permission } from '@/platform/rbac';
import { getUserPermissions } from './application/staff';
import { isTwoFactorEnabled } from './application/two-factor';
import { getAuth } from './infra/auth';

/** Une session du personnel expire après 12 h, quelle que soit l'activité. */
const STAFF_SESSION_MS = 12 * 3600_000;

export interface SessionUser {
  id: string;
  sessionId: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  isStaff: boolean;
  twoFactorEnabled: boolean;
}

/** Utilisateur connecté, lu une seule fois par requête. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const result = await getAuth().api.getSession({ headers: await headers() });
  if (!result) return null;
  const user = result.user as typeof result.user & { phoneNumber?: string | null; phoneNumberVerified?: boolean | null; twoFactorEnabled?: boolean | null };
  if (user.status !== 'active') return null;
  if (user.isStaff && Date.now() - new Date(result.session.createdAt).getTime() > STAFF_SESSION_MS) return null;
  return {
    id: user.id,
    sessionId: result.session.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    phone: user.phoneNumber ?? null,
    phoneVerified: user.phoneNumberVerified ?? false,
    isStaff: user.isStaff ?? false,
    twoFactorEnabled: user.twoFactorEnabled ?? false,
  };
});

const mfaMissing = async (user: SessionUser) => user.isStaff && !user.twoFactorEnabled && (await isTwoFactorEnabled());

/** Auteur courant pour les cas d'usage. Si la double authentification est en service, le personnel qui ne l'a pas configurée n'a aucun droit. */
export const getActor = cache(async (): Promise<Actor> => {
  const user = await getSessionUser();
  if (!user) return guestActor;
  const permissions = user.isStaff && !(await mfaMissing(user)) ? (await getUserPermissions(user.id)).permissions : new Set<string>();
  return { type: 'user', userId: user.id, name: user.name, isStaff: user.isStaff, permissions };
});

/** Droits actuels d'un auteur déjà identifié, pour les connexions qui restent ouvertes (hors du cache de la requête). */
export async function refreshActor(user: SessionUser, actor: Actor): Promise<Actor> {
  return { ...actor, permissions: (await mfaMissing(user)) ? new Set() : (await getUserPermissions(user.id)).permissions };
}

/** Client ou personnel connecté, sinon redirection vers la connexion. */
export async function requireUser(returnTo: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(`/connexion?suite=${encodeURIComponent(returnTo)}`);
  return user;
}

/** Garde des pages du back-office. La vérification fine reste faite par chaque cas d'usage. */
export async function requireStaff(...anyOf: Permission[]): Promise<Actor> {
  const user = await getSessionUser();
  if (!user) redirect('/connexion?suite=/admin');
  if (!user.isStaff) redirect('/compte');
  if (await mfaMissing(user)) redirect('/securite');
  const actor = await getActor();
  if (anyOf.length && !can(actor, ...anyOf)) redirect('/admin/acces-refuse');
  return actor;
}

/** À utiliser dans les Server Actions : pas de redirection, erreur explicite. */
export async function requireActionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AppError('UNAUTHENTICATED', 'Votre session a expiré. Reconnectez-vous.');
  return user;
}

/** N'accepte que des chemins internes pour éviter une redirection ouverte. */
export function safeReturnTo(value: string | undefined, fallback: string): string {
  return value && /^\/(?![/\\])[^\s\\]*$/.test(value) ? value : fallback;
}
