import 'server-only';
import { and, eq } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { SUPER_ADMIN } from '@/platform/rbac';
import { roles, userRoles, users } from '../infra/schema';
import { MIN_PASSWORD_LENGTH } from '../infra/auth';
import { ensureDefaultRoles } from './staff';
import { createUser, hashPassword } from './users';

/** Premier super administrateur, créé en ligne de commande (pnpm admin:create). */
export async function createFirstAdmin(input: { name: string; email: string; password: string }): Promise<'created' | 'exists'> {
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError('VALIDATION_FAILED', `Mot de passe : ${MIN_PASSWORD_LENGTH} caractères minimum.`);
  }
  await ensureDefaultRoles();
  const passwordHash = await hashPassword(input.password);
  return getDb().transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(roles.code, SUPER_ADMIN), eq(users.status, 'active'))).limit(1);
    if (existing) return 'exists';
    const userId = await createUser(tx, { ...input, email: input.email.toLowerCase(), passwordHash, isStaff: true });
    const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, SUPER_ADMIN));
    await tx.insert(userRoles).values({ userId, roleId: role!.id });
    await recordAudit(tx, { actor: { type: 'system' }, action: 'staff.first_admin_created', entityType: 'user', entityId: userId });
    return 'created';
  });
}

/**
 * Garantit qu'un compte précis est super administrateur (pnpm admin:create, compte défini dans l'environnement).
 * - compte absent : créé avec ce mot de passe ;
 * - compte existant : passe personnel et reçoit le rôle super administrateur ; son mot de passe n'est pas modifié.
 * Réservé à la ligne de commande (accès au serveur) : aucune route web n'y mène.
 */
export async function ensureSuperAdmin(input: { name: string; email: string; password: string }): Promise<'created' | 'promoted' | 'unchanged'> {
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError('VALIDATION_FAILED', `Mot de passe : ${MIN_PASSWORD_LENGTH} caractères minimum.`);
  }
  await ensureDefaultRoles();
  const email = input.email.toLowerCase();
  const passwordHash = await hashPassword(input.password);
  return getDb().transaction(async (tx) => {
    const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, SUPER_ADMIN));
    const [existing] = await tx.select({ id: users.id, isStaff: users.isStaff, status: users.status }).from(users).where(eq(users.email, email));
    if (!existing) {
      const userId = await createUser(tx, { name: input.name, email, passwordHash, isStaff: true });
      await tx.insert(userRoles).values({ userId, roleId: role!.id });
      await recordAudit(tx, { actor: { type: 'system' }, action: 'staff.admin_created_cli', entityType: 'user', entityId: userId });
      return 'created';
    }
    const [hasRole] = await tx.select({ userId: userRoles.userId }).from(userRoles).where(and(eq(userRoles.userId, existing.id), eq(userRoles.roleId, role!.id)));
    if (hasRole && existing.isStaff && existing.status === 'active') return 'unchanged';
    await tx.update(users).set({ isStaff: true, status: 'active' }).where(eq(users.id, existing.id));
    if (!hasRole) await tx.insert(userRoles).values({ userId: existing.id, roleId: role!.id });
    await recordAudit(tx, { actor: { type: 'system' }, action: 'staff.admin_promoted_cli', entityType: 'user', entityId: existing.id });
    return 'promoted';
  });
}
