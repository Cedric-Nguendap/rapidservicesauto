import 'server-only';
import { and, asc, between, eq, inArray } from 'drizzle-orm';
import { hasConsent, listCustomerVehicles, unsubscribeUrl } from '@/modules/customers';
import { customers, customerVehicles } from '@/modules/customers/infra/schema';
import { isDeliverable, notify } from '@/modules/notifications';
import { recordAudit } from '@/platform/audit';
import { getEnv } from '@/platform/config/env';
import { getDb } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { can, toAuditActor, type Actor } from '@/platform/rbac';
import { getSetting } from '@/platform/settings';
import { checkMaintenance, isoDay, OPEN_MAINTENANCE, reminderTask, reminderWindow, type MaintenanceInput } from '../domain/maintenance';
import { maintenanceReminders } from '../infra/schema';

const requirePlanner = (actor: Actor) => {
  if (!can(actor, 'interventions.manage') && !can(actor, 'customers.manage')) throw new AppError('FORBIDDEN', 'Accès refusé.');
};

/** Fixe un entretien à prévoir sur un véhicule (souvent en fin d'intervention). */
export async function planMaintenance(actor: Actor, vehicleId: string, input: MaintenanceInput & { interventionId?: string | null }): Promise<string> {
  requirePlanner(actor);
  const problem = checkMaintenance(input, isoDay(new Date()));
  if (problem) throw new AppError('VALIDATION_FAILED', problem);
  return getDb().transaction(async (tx) => {
    const [vehicle] = await tx.select({ customerId: customerVehicles.customerId }).from(customerVehicles).where(eq(customerVehicles.id, vehicleId));
    if (!vehicle) throw new AppError('NOT_FOUND', 'Véhicule introuvable.');
    const [row] = await tx.insert(maintenanceReminders).values({
      customerVehicleId: vehicleId, customerId: vehicle.customerId, task: input.task.trim(), dueDate: input.dueDate, dueMileage: input.dueMileage ?? null,
      interventionId: input.interventionId ?? null, createdBy: actor.userId,
    }).returning({ id: maintenanceReminders.id });
    await recordAudit(tx, { actor: toAuditActor(actor), action: 'maintenance.planned', entityType: 'customer_vehicle', entityId: vehicleId, after: { id: row!.id, task: input.task.trim(), dueDate: input.dueDate } });
    return row!.id;
  });
}

/** Clôture d'une échéance : réalisée ou annulée. */
export async function closeMaintenance(actor: Actor, id: string, status: 'done' | 'cancelled'): Promise<void> {
  requirePlanner(actor);
  await getDb().transaction(async (tx) => {
    const [row] = await tx.update(maintenanceReminders).set({ status, updatedAt: new Date() })
      .where(and(eq(maintenanceReminders.id, id), inArray(maintenanceReminders.status, OPEN_MAINTENANCE))).returning();
    if (!row) throw new AppError('PRECONDITION_FAILED', 'Cette échéance est déjà clôturée.');
    await recordAudit(tx, { actor: toAuditActor(actor), action: `maintenance.${status}`, entityType: 'customer_vehicle', entityId: row.customerVehicleId, after: { id, status } });
  });
}

/** Échéances d'un véhicule (carnet d'entretien), les plus proches d'abord ; `open` : seulement celles à suivre. */
export const listMaintenance = (vehicleId: string, { open = false } = {}) =>
  getDb().select().from(maintenanceReminders)
    .where(and(eq(maintenanceReminders.customerVehicleId, vehicleId), open ? inArray(maintenanceReminders.status, OPEN_MAINTENANCE) : undefined))
    .orderBy(asc(maintenanceReminders.dueDate));

/**
 * Rappels d'entretien (tâche quotidienne) : échéances prévues dans les `marketing.maintenance_reminder_days`
 * prochains jours, un seul rappel par échéance, uniquement aux clients ayant accepté les messages commerciaux
 * (vérifié aussi à l'envoi, canal par canal). Paramètre vide : aucun rappel.
 */
export async function sendMaintenanceReminders(now = new Date()): Promise<number> {
  const days = await getSetting('marketing.maintenance_reminder_days');
  if (!days) return 0;
  const { from, to } = reminderWindow(isoDay(now), days);
  const db = getDb();
  const due = await db.select({ reminder: maintenanceReminders, name: customers.name, email: customers.email, phone: customers.phone, anonymizedAt: customers.anonymizedAt })
    .from(maintenanceReminders).innerJoin(customers, eq(customers.id, maintenanceReminders.customerId))
    .where(and(eq(maintenanceReminders.status, 'planned'), between(maintenanceReminders.dueDate, from, to)))
    .orderBy(asc(maintenanceReminders.dueDate)).limit(500);

  let sent = 0;
  for (const { reminder, name, email, phone, anonymizedAt } of due) {
    const [emailOk, smsOk, whatsappOk] = anonymizedAt ? [false, false, false] : await Promise.all([
      isDeliverable(email) ? hasConsent(reminder.customerId, 'marketing_email') : false,
      phone ? hasConsent(reminder.customerId, 'marketing_sms') : false,
      phone ? hasConsent(reminder.customerId, 'marketing_whatsapp') : false,
    ]);
    const vehicle = (await listCustomerVehicles(reminder.customerId)).find((v) => v.id === reminder.customerVehicleId);
    await db.transaction(async (tx) => {
      // Réclamation conditionnelle : deux exécutions simultanées n'envoient jamais deux rappels.
      const [claimed] = await tx.update(maintenanceReminders).set({ status: 'reminded', remindedAt: now, updatedAt: now })
        .where(and(eq(maintenanceReminders.id, reminder.id), eq(maintenanceReminders.status, 'planned'))).returning({ id: maintenanceReminders.id });
      if (!claimed || (!emailOk && !smsOk && !whatsappOk)) return;
      await notify(tx, {
        event: 'marketing.maintenance_due', dedupeKey: `maintenance:${reminder.id}`,
        channels: [...(emailOk ? ['email' as const] : []), ...(smsOk ? ['sms' as const] : []), ...(whatsappOk ? ['whatsapp' as const] : [])],
        to: { email, phone, customerId: reminder.customerId },
        data: {
          name: name.split(' ')[0] ?? name, vehicle: vehicle?.nickname ?? vehicle?.label ?? 'véhicule', task: reminderTask(reminder.task, reminder.dueMileage),
          url: `${getEnv().APP_URL}/garage/rendez-vous`, unsubscribeUrl: unsubscribeUrl(reminder.customerId, emailOk ? 'email' : 'sms'),
        },
      });
      sent++;
    });
  }
  return sent;
}
