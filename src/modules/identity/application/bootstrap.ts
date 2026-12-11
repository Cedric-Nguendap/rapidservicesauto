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
