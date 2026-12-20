import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/platform/db/client';
import { notifications } from '@/modules/notifications/infra/schema';
import { registerCustomer } from '@/modules/customers';
import { guestActor, systemActor, type Actor } from '@/platform/rbac';
import { consumePhoneCode, sendPhoneCode } from './application/phone-codes';
import { createFirstAdmin, ensureSuperAdmin } from './application/bootstrap';
import { ensureDefaultRoles, getUserPermissions, inviteStaff, listRoles, updateRolePermissions, updateStaff } from './application/staff';
import { getAuth } from './infra/auth';
import { isSessionOpen, isTwoFactorEnabled, resetAllTwoFactor, setTwoFactorEnabled } from './application/two-factor';
import { roles, sessions, twoFactors, users } from './infra/schema';

const root = systemActor('test');
const actorFor = async (userId: string): Promise<Actor> => ({
  type: 'user', userId, name: 'Test', isStaff: true, permissions: (await getUserPermissions(userId)).permissions,
});
const roleId = async (code: string) => (await getDb().select().from(roles).where(eq(roles.code, code)))[0]!.id;

beforeAll(ensureDefaultRoles);

describe('identité et droits', () => {
  it('crée un seul premier super administrateur', async () => {
    const input = { name: 'Premier admin', email: 'premier@exemple.test', password: 'mot-de-passe-1' };
    expect(await createFirstAdmin(input)).toBe('created');
    expect(await createFirstAdmin({ ...input, email: 'autre@exemple.test' })).toBe('exists');
  });


  it('inscrit un client, connecte par téléphone et refuse un doublon', async () => {
    const input = { name: 'Client Test', phone: '+24177000001', email: null, password: 'mot-de-passe-1', marketing: false };
    const { userId } = await registerCustomer(input);
    const result = await getAuth().api.signInPhoneNumber({ body: { phoneNumber: input.phone, password: input.password } });
    expect((result as { user: { id: string } }).user.id).toBe(userId);
    await expect(getAuth().api.signInPhoneNumber({ body: { phoneNumber: input.phone, password: 'mauvais' } })).rejects.toThrow();
    await expect(registerCustomer(input)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('un code SMS ne sert qu’une fois et se bloque après cinq essais', async () => {
    const phone = '+24177000002';
    const readCode = async () => {
      const rows = await getDb().select().from(notifications).where(eq(notifications.recipient, phone)).orderBy(notifications.createdAt);
      return (rows.at(-1)!.payload as { code: string }).code;
    };
    await sendPhoneCode('verify', phone);
    const code = await readCode();
    await consumePhoneCode('verify', phone, code);
    await expect(consumePhoneCode('verify', phone, code)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await sendPhoneCode('verify', phone);
    const second = await readCode();
    const wrong = second === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(consumePhoneCode('verify', phone, wrong)).rejects.toThrow();
    await expect(consumePhoneCode('verify', phone, second)).rejects.toThrow();
  });

  it('un mécanicien n’a que ses droits et ne peut pas inviter', async () => {
    const id = await inviteStaff(root, { name: 'Mécano', email: 'mecano@exemple.test', phone: null, jobTitle: null, roleIds: [await roleId('mechanic')] });
    const actor = await actorFor(id);
    expect([...actor.permissions].sort()).toEqual(['garage.read', 'interventions.assigned', 'stock.read']);
    await expect(listRoles(actor)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(listRoles(guestActor)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('empêche l’élévation de privilèges et la perte du dernier super administrateur', async () => {
    const superRole = await roleId('super_admin');
    const adminRole = await roleId('admin');
    const id = await inviteStaff(root, { name: 'Gérant', email: 'gerant@exemple.test', phone: null, jobTitle: null, roleIds: [adminRole] });
    const gerant: Actor = { ...(await actorFor(id)), permissions: new Set(['staff.manage', 'staff.read']) };
    await expect(inviteStaff(gerant, { name: 'X', email: 'x@exemple.test', phone: null, jobTitle: null, roleIds: [superRole] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(updateRolePermissions(gerant, adminRole, ['audit.read'])).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const [first] = await getDb().select().from(users).where(eq(users.email, 'premier@exemple.test'));
    await expect(updateStaff(root, first!.id, { name: 'Premier', phone: null, jobTitle: null, roleIds: [adminRole], suspended: false })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('un compte suspendu ne peut plus ouvrir de session', async () => {
    const phone = '+24177000003';
    const { userId } = await registerCustomer({ name: 'Suspendu', phone, email: null, password: 'mot-de-passe-1', marketing: false });
    await getDb().update(users).set({ status: 'suspended' }).where(eq(users.id, userId));
    await expect(getAuth().api.signInPhoneNumber({ body: { phoneNumber: phone, password: 'mot-de-passe-1' } })).rejects.toThrow();
  });

  it('active, désactive et réinitialise la double authentification de tous les comptes', async () => {
    const credentials = { phoneNumber: '+24177000004', password: 'mot-de-passe-1' };
    const { userId } = await registerCustomer({ name: 'Client OTP', phone: credentials.phoneNumber, email: null, password: credentials.password, marketing: false });
    await getDb().insert(twoFactors).values({ userId, secret: 'x', backupCodes: 'x' });
    await getDb().update(users).set({ twoFactorEnabled: true }).where(eq(users.id, userId));
    const connect = async () => getAuth({ askCode: await isTwoFactorEnabled() }).api.signInPhoneNumber({ body: credentials });

    await expect(setTwoFactorEnabled({ ...root, permissions: new Set(['settings.read']) }, false)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await setTwoFactorEnabled(root, true);
    expect(await connect()).toHaveProperty('twoFactorRedirect', true);

    await setTwoFactorEnabled(root, false);
    expect(await connect()).toHaveProperty('token');
    const [open] = await getDb().select().from(sessions).where(eq(sessions.userId, userId));
    expect(await isSessionOpen(open!.id)).toBe(true);

    await expect(resetAllTwoFactor({ ...root, permissions: new Set(['settings.manage']) })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await resetAllTwoFactor(root)).accounts).toBe(1);
    expect(await isSessionOpen(open!.id)).toBe(false);
    expect(await getDb().select().from(sessions)).toHaveLength(0);
    expect(await getDb().select().from(twoFactors)).toHaveLength(0);
    // Réactivée après remise à zéro : le compte se reconnecte avec son seul mot de passe, sans ancien code.
    await setTwoFactorEnabled(root, true);
    expect(await connect()).toHaveProperty('token');
  });

  // En dernier : ajoute des super administrateurs, ce qui changerait le test du « dernier super administrateur ».
  it('garantit le compte administrateur défini dans l’environnement, sans toucher un mot de passe existant', async () => {
    const input = { name: 'Admin env', email: 'Admin.Env@exemple.test', password: 'mot-de-passe-env-1' };
    expect(await ensureSuperAdmin(input)).toBe('created');
    expect(await ensureSuperAdmin(input)).toBe('unchanged');
    const [user] = await getDb().select().from(users).where(eq(users.email, 'admin.env@exemple.test'));
    expect((await getUserPermissions(user!.id)).roles).toContain('super_admin');
    const { userId } = await registerCustomer({ name: 'Client promu', phone: '+24177000009', email: 'promu@exemple.test', password: 'mot-de-passe-1', marketing: false });
    expect(await ensureSuperAdmin({ name: 'x', email: 'promu@exemple.test', password: 'autre-mot-de-passe' })).toBe('promoted');
    expect((await getDb().select().from(users).where(eq(users.id, userId)))[0]!.isStaff).toBe(true);
    await expect(ensureSuperAdmin({ ...input, password: 'court' })).rejects.toThrow(/caractères/);
  });
});
