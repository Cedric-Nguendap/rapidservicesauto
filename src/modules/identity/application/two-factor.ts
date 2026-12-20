import 'server-only';
import { and, count, eq, gt, like, or } from 'drizzle-orm';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { getSetting, updateSetting } from '@/platform/settings';
import { sessions, twoFactors, users, verifications } from '../infra/schema';

const SETTING = 'security.two_factor_enabled';

/**
 * Double authentification (code OTP) en service pour tous les comptes : obligatoire pour le personnel, demandée aux
 * clients qui l'ont activée. Hors service : aucun code n'est demandé à personne. Le choix fait dans le back-office
 * l'emporte ; tant qu'il n'a pas été fait, `STAFF_MFA_REQUIRED` s'applique.
 */
export async function isTwoFactorEnabled(): Promise<boolean> {
  return (await getSetting(SETTING)) ?? getEnv().STAFF_MFA_REQUIRED;
}

/** Les configurations existantes sont conservées : elles resservent telles quelles à la réactivation. */
export async function setTwoFactorEnabled(actor: Actor, enabled: boolean): Promise<void> {
  requirePermission(actor, 'settings.manage');
  const result = await updateSetting(SETTING, enabled, toAuditActor(actor));
  if (!result.ok) throw result.error;
}

export async function getTwoFactorOverview(actor: Actor) {
  requirePermission(actor, 'settings.read');
  const db = getDb();
  const [enabled, accounts, [open]] = await Promise.all([
    isTwoFactorEnabled(),
    db.select({ isStaff: users.isStaff, configured: users.twoFactorEnabled, total: count() })
      .from(users).where(eq(users.status, 'active')).groupBy(users.isStaff, users.twoFactorEnabled),
    db.select({ total: count() }).from(sessions).where(gt(sessions.expiresAt, new Date())),
  ]);
  const sum = (isStaff: boolean, configuredOnly: boolean) =>
    accounts.filter((a) => a.isStaff === isStaff && (a.configured || !configuredOnly)).reduce((n, a) => n + a.total, 0);
  return { enabled, staff: sum(true, false), staffConfigured: sum(true, true), customersConfigured: sum(false, true), openSessions: open!.total };
}

/**
 * Remise à zéro générale : efface la double authentification de tous les comptes et ferme toutes les sessions
 * (personnel et clients, y compris celle de l'auteur). Chacun se reconnecte avec son mot de passe.
 */
export async function resetAllTwoFactor(actor: Actor): Promise<{ accounts: number; sessions: number }> {
  requirePermission(actor, 'staff.manage');
  return getDb().transaction(async (tx) => {
    await tx.delete(twoFactors);
    const reset = await tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.twoFactorEnabled, true)).returning({ id: users.id });
    // Connexions en attente de leur code et appareils de confiance.
    await tx.delete(verifications).where(or(like(verifications.identifier, '2fa-%'), like(verifications.identifier, 'trust-device-%')));
    const closed = await tx.delete(sessions).returning({ id: sessions.id });
    const outcome = { accounts: reset.length, sessions: closed.length };
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'security.two_factor_reset_all', entityType: 'site_setting', entityId: SETTING, after: outcome });
    return outcome;
  });
}

/** La session existe encore : faux dès une déconnexion à distance, une suspension ou un changement de mot de passe. */
export async function isSessionOpen(sessionId: string): Promise<boolean> {
  const [row] = await getDb().select({ id: sessions.id }).from(sessions).where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, new Date())));
  return !!row;
}
