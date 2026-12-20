import 'server-only';
import { and, desc, eq, gt, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { getDb, type Executor } from '@/platform/db/client';
import { can, type Actor, type Permission } from '@/platform/rbac';
import type { AlertKind, StaffAlert } from './kinds';
import { staffAlertReads, staffAlerts } from './schema';

export { ALERT_KINDS, type AlertKind, type StaffAlert } from './kinds';

/** Canal PostgreSQL LISTEN/NOTIFY des nouvelles alertes (charge utile : identifiant de l'alerte). */
export const ALERT_CHANNEL = 'rsa_staff_alerts';
const RETENTION_DAYS = 90;

interface AlertContent {
  kind: AlertKind;
  title: string;
  body?: string | null;
  /** Lien interne du back-office (« /admin/commandes/… »). */
  url: string;
}

export interface AlertInput extends AlertContent {
  /** Droit de ceux que l'alerte concerne : celui d'agir sur l'élément, pas seulement de le consulter. */
  permission: Permission;
  /** Second droit exigé, pour n'alerter que le métier concerné. */
  alsoRequires?: Permission;
}

/**
 * Lève une alerte pour le personnel. À appeler DANS la transaction de l'opération : PostgreSQL ne diffuse la
 * notification qu'à la validation, donc une opération annulée ne sonne jamais.
 */
export const raiseAlert = (executor: Executor, input: AlertInput): Promise<void> =>
  insertAlert(executor, { ...input, alsoRequires: input.alsoRequires ?? null, recipientId: null });

/** Alerte une personne précise d'une tâche qui lui est confiée. Rien si elle est elle-même l'auteur de l'action. */
export async function alertPerson(executor: Executor, recipientId: string, author: Actor, input: AlertContent): Promise<void> {
  if (recipientId !== author.userId) await insertAlert(executor, { ...input, permission: PERSONAL, alsoRequires: null, recipientId });
}

/** Valeur de `permission` pour une alerte personnelle : aucun rôle ne la possède. */
const PERSONAL = 'personal';

async function insertAlert(executor: Executor, { body, ...values }: AlertContent & { permission: string; alsoRequires: string | null; recipientId: string | null }) {
  const [row] = await executor.insert(staffAlerts).values({ ...values, body: body ?? null }).returning({ id: staffAlerts.id });
  await executor.execute(sql`select pg_notify(${ALERT_CHANNEL}, ${row!.id})`);
}

/** Même règle que `canSeeAlert`, appliquée en base. */
function visibleTo(actor: Actor): SQL | undefined {
  if (can(actor, 'alerts.all')) return undefined;
  const granted = [...actor.permissions, '—'];
  return or(
    actor.userId ? eq(staffAlerts.recipientId, actor.userId) : undefined,
    and(isNull(staffAlerts.recipientId), inArray(staffAlerts.permission, granted), or(isNull(staffAlerts.alsoRequires), inArray(staffAlerts.alsoRequires, granted))),
  );
}

export const toStaffAlert = (row: typeof staffAlerts.$inferSelect): StaffAlert => ({
  id: row.id, kind: row.kind as AlertKind, title: row.title, body: row.body, url: row.url, createdAt: row.createdAt.toISOString(),
});

/** L'alerte concerne-t-elle ce membre du personnel ? */
export function canSeeAlert(actor: Actor, row: { permission: string; alsoRequires: string | null; recipientId: string | null }): boolean {
  if (!actor.isStaff) return false;
  if (can(actor, 'alerts.all')) return true;
  if (row.recipientId) return row.recipientId === actor.userId;
  return actor.permissions.has(row.permission) && (!row.alsoRequires || actor.permissions.has(row.alsoRequires));
}

export async function getAlert(id: string) {
  const [row] = await getDb().select().from(staffAlerts).where(eq(staffAlerts.id, id));
  return row ?? null;
}

/** Alertes visibles, les plus récentes d'abord ; `after` : seulement celles créées après cet identifiant. */
export async function listAlerts(actor: Actor, options: { after?: string | null; limit?: number } = {}): Promise<StaffAlert[]> {
  if (!actor.isStaff) return [];
  const rows = await getDb().select().from(staffAlerts)
    .where(and(visibleTo(actor), options.after ? gt(staffAlerts.id, options.after) : undefined))
    .orderBy(desc(staffAlerts.id)).limit(options.limit ?? 30);
  return rows.map(toStaffAlert);
}

export async function lastReadAlertId(actor: Actor): Promise<string | null> {
  if (!actor.userId) return null;
  const [row] = await getDb().select({ id: staffAlertReads.lastReadId }).from(staffAlertReads).where(eq(staffAlertReads.userId, actor.userId));
  return row?.id ?? null;
}

export async function countUnreadAlerts(actor: Actor): Promise<number> {
  if (!actor.isStaff || !actor.userId) return 0;
  const lastRead = await lastReadAlertId(actor);
  const [row] = await getDb().select({ n: sql<number>`count(*)::int` }).from(staffAlerts)
    .where(and(visibleTo(actor), lastRead ? gt(staffAlerts.id, lastRead) : undefined));
  return row?.n ?? 0;
}

/** Marque comme lues toutes les alertes jusqu'à `upTo` inclus (jamais de retour en arrière). */
export async function markAlertsRead(actor: Actor, upTo: string): Promise<void> {
  if (!actor.isStaff || !actor.userId) return;
  await getDb().insert(staffAlertReads).values({ userId: actor.userId, lastReadId: upTo })
    .onConflictDoUpdate({
      target: staffAlertReads.userId,
      set: { lastReadId: upTo, updatedAt: new Date() },
      setWhere: lt(staffAlertReads.lastReadId, upTo),
    });
}

/** Purge des alertes anciennes (tâche de nettoyage quotidienne). */
export async function purgeAlerts(now = new Date()): Promise<void> {
  await getDb().delete(staffAlerts).where(lt(staffAlerts.createdAt, new Date(now.getTime() - RETENTION_DAYS * 86_400_000)));
}
