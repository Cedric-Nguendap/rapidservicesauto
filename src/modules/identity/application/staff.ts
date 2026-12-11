import 'server-only';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getDb, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { ALL_PERMISSIONS, DEFAULT_ROLES, requirePermission, SUPER_ADMIN, toAuditActor, type Actor, type Permission } from '@/platform/rbac';
import { randomToken } from '@/platform/security/tokens';
import { getAuth } from '../infra/auth';
import { rolePermissions, roles, sessions, twoFactors, userRoles, users } from '../infra/schema';
import { createUser, hashPassword } from './users';

/** Crée les rôles système manquants avec la matrice validée. Ne modifie jamais un rôle existant. */
export async function ensureDefaultRoles(): Promise<void> {
  await getDb().transaction(async (tx) => {
    for (const [code, role] of Object.entries(DEFAULT_ROLES)) {
      const [created] = await tx
        .insert(roles)
        .values({ code, name: role.name, description: role.description, isSystem: true })
        .onConflictDoNothing({ target: roles.code })
        .returning({ id: roles.id });
      if (created && role.permissions.length) {
        await tx.insert(rolePermissions).values(role.permissions.map((permission) => ({ roleId: created.id, permission })));
      }
    }
  });
}

export async function getUserPermissions(userId: string): Promise<{ roles: string[]; roleNames: string[]; permissions: Set<string> }> {
  const rows = await getDb()
    .select({ code: roles.code, name: roles.name, permission: rolePermissions.permission })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(eq(userRoles.userId, userId));
  const codes = [...new Set(rows.map((r) => r.code))];
  return {
    roles: codes,
    roleNames: [...new Set(rows.map((r) => r.name))],
    permissions: new Set(codes.includes(SUPER_ADMIN) ? ALL_PERMISSIONS : rows.flatMap((r) => r.permission ?? [])),
  };
}

export async function listStaff(actor: Actor) {
  requirePermission(actor, 'staff.read');
  const rows = await getDb()
    .select({
      id: users.id, name: users.name, email: users.email, phone: users.phoneNumber, status: users.status, jobTitle: users.jobTitle,
      twoFactorEnabled: users.twoFactorEnabled, lastLoginAt: users.lastLoginAt, roleId: roles.id, roleName: roles.name,
    })
    .from(users)
    .leftJoin(userRoles, eq(userRoles.userId, users.id))
    .leftJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(users.isStaff, true))
    .orderBy(asc(users.name));
  const byId = new Map<string, Omit<(typeof rows)[number], 'roleId' | 'roleName'> & { roles: { id: string; name: string }[] }>();
  for (const { roleId, roleName, ...user } of rows) {
    const entry = byId.get(user.id) ?? { ...user, roles: [] };
    if (roleId) entry.roles.push({ id: roleId, name: roleName! });
    byId.set(user.id, entry);
  }
  return [...byId.values()];
}

/** Personnel actif détenant une permission (affectation de mécaniciens ou de livreurs). */
export async function listStaffWithPermission(permission: Permission): Promise<{ id: string; name: string }[]> {
  return getDb()
    .selectDistinct({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(users.isStaff, true), eq(users.status, 'active'), eq(rolePermissions.permission, permission), ne(roles.code, SUPER_ADMIN)))
    .orderBy(asc(users.name));
}

export async function listRoles(actor: Actor) {
  requirePermission(actor, 'staff.read');
  const db = getDb();
  const [list, grants] = await Promise.all([db.select().from(roles).orderBy(asc(roles.createdAt)), db.select().from(rolePermissions)]);
  return list.map((role) => ({ ...role, permissions: grants.filter((g) => g.roleId === role.id).map((g) => g.permission) }));
}

async function assertRolesAssignable(tx: Transaction, actor: Actor, roleIds: string[]) {
  const found = await tx.select({ id: roles.id, code: roles.code }).from(roles).where(inArray(roles.id, roleIds));
  if (found.length !== new Set(roleIds).size) throw new AppError('VALIDATION_FAILED', 'Rôle inconnu.');
  // Empêche une élévation de privilèges : seul un super administrateur peut en nommer un autre.
  if (actor.type === 'user' && found.some((r) => r.code === SUPER_ADMIN)) {
    const { roles: own } = await getUserPermissions(actor.userId!);
    if (!own.includes(SUPER_ADMIN)) throw new AppError('FORBIDDEN', 'Seul un super administrateur peut attribuer ce rôle.');
  }
}

async function assertSuperAdminRemains(tx: Transaction, excludedUserId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(726431002)`);
  const remaining = await tx
    .select({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(roles.code, SUPER_ADMIN), eq(users.status, 'active'), ne(users.id, excludedUserId)))
    .limit(1);
  if (!remaining.length) throw new AppError('CONFLICT', 'Il doit rester au moins un super administrateur actif.');
}

/** Crée un membre du personnel et lui envoie un lien pour choisir son mot de passe. */
export async function inviteStaff(
  actor: Actor,
  input: { name: string; email: string; phone: string | null; jobTitle: string | null; roleIds: string[] },
): Promise<string> {
  requirePermission(actor, 'staff.manage');
  if (!input.roleIds.length) throw new AppError('VALIDATION_FAILED', 'Choisissez au moins un rôle.', { fieldErrors: { roleIds: 'Au moins un rôle' } });
  const passwordHash = await hashPassword(randomToken());
  const userId = await getDb().transaction(async (tx) => {
    await assertRolesAssignable(tx, actor, input.roleIds);
    const id = await createUser(tx, { ...input, passwordHash, isStaff: true, status: 'invited' });
    await tx.insert(userRoles).values(input.roleIds.map((roleId) => ({ userId: id, roleId, grantedBy: actor.userId })));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'staff.invited', entityType: 'user', entityId: id, after: { name: input.name, email: input.email, roleIds: input.roleIds } });
    return id;
  });
  await getAuth().api.requestPasswordReset({ body: { email: input.email } });
  return userId;
}

export async function resendInvitation(actor: Actor, userId: string): Promise<void> {
  requirePermission(actor, 'staff.manage');
  const [user] = await getDb().select().from(users).where(and(eq(users.id, userId), eq(users.status, 'invited')));
  if (!user) throw new AppError('CONFLICT', 'Cette personne a déjà activé son compte.');
  await getAuth().api.requestPasswordReset({ body: { email: user.email } });
}

export async function updateStaff(
  actor: Actor,
  userId: string,
  input: { name: string; phone: string | null; jobTitle: string | null; roleIds: string[]; suspended: boolean },
): Promise<void> {
  requirePermission(actor, 'staff.manage');
  if (!input.roleIds.length) throw new AppError('VALIDATION_FAILED', 'Choisissez au moins un rôle.', { fieldErrors: { roleIds: 'Au moins un rôle' } });
  await getDb().transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(and(eq(users.id, userId), eq(users.isStaff, true))).for('update');
    if (!user) throw new AppError('NOT_FOUND', 'Membre du personnel introuvable.');
    if (userId === actor.userId && input.suspended) throw new AppError('CONFLICT', 'Vous ne pouvez pas désactiver votre propre compte.');
    await assertRolesAssignable(tx, actor, input.roleIds);
    const before = await tx.select({ id: roles.id, code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, userId));
    const superAdmin = before.find((r) => r.code === SUPER_ADMIN);
    if (superAdmin && (input.suspended || !input.roleIds.includes(superAdmin.id))) {
      await assertRolesAssignable(tx, actor, [superAdmin.id]);
      await assertSuperAdminRemains(tx, userId);
    }
    const status = input.suspended ? 'suspended' : user.status === 'suspended' ? 'active' : user.status;
    await tx.update(users).set({ name: input.name, phoneNumber: input.phone, jobTitle: input.jobTitle, status }).where(eq(users.id, userId));
    await tx.delete(userRoles).where(eq(userRoles.userId, userId));
    await tx.insert(userRoles).values(input.roleIds.map((roleId) => ({ userId, roleId, grantedBy: actor.userId })));
    if (input.suspended) await tx.delete(sessions).where(eq(sessions.userId, userId));
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: 'staff.updated', entityType: 'user', entityId: userId,
      before: { name: user.name, status: user.status, roles: before.map((r) => r.id) }, after: { name: input.name, status, roles: input.roleIds },
    });
  });
}

/** Téléphone perdu : retire la double authentification, à reconfigurer à la prochaine connexion. */
export async function resetStaffTwoFactor(actor: Actor, userId: string): Promise<void> {
  requirePermission(actor, 'staff.manage');
  await getDb().transaction(async (tx) => {
    await tx.delete(twoFactors).where(eq(twoFactors.userId, userId));
    await tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'staff.two_factor_reset', entityType: 'user', entityId: userId });
  });
}

export async function updateRolePermissions(actor: Actor, roleId: string, permissions: string[]): Promise<void> {
  requirePermission(actor, 'staff.manage');
  const valid = permissions.filter((p): p is Permission => (ALL_PERMISSIONS as string[]).includes(p));
  await getDb().transaction(async (tx) => {
    const [role] = await tx.select().from(roles).where(eq(roles.id, roleId)).for('update');
    if (!role) throw new AppError('NOT_FOUND', 'Rôle introuvable.');
    if (role.code === SUPER_ADMIN) throw new AppError('CONFLICT', 'Le super administrateur garde toujours tous les droits.');
    if (actor.type === 'user') {
      const beyond = valid.filter((p) => !actor.permissions.has(p));
      if (beyond.length) throw new AppError('FORBIDDEN', 'Vous ne pouvez pas accorder un droit que vous ne possédez pas.');
    }
    const before = await tx.select({ p: rolePermissions.permission }).from(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    if (valid.length) await tx.insert(rolePermissions).values(valid.map((permission) => ({ roleId, permission })));
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'role.permissions_updated', entityType: 'role', entityId: role.code, before: before.map((b) => b.p).sort(), after: [...valid].sort() });
  });
}
