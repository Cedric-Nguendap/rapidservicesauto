import { eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { saveCustomer, saveVehicleForCustomer, setMarketingPreferences, listCustomerVehicles } from '@/modules/customers';
import { notifications } from '@/modules/notifications/infra/schema';
import { getDb } from '@/platform/db/client';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { closeMaintenance, listMaintenance, planMaintenance, sendMaintenanceReminders } from './index';
import { maintenanceReminders } from './infra/schema';

const root = systemActor('test');
const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

async function customerWithVehicle(name: string, consent: { email: boolean; sms: boolean }) {
  const customerId = await saveCustomer(root, {
    id: null, type: 'individual', name, companyName: null, taxId: null, tradeRegister: null,
    email: `${name.toLowerCase().replace(/\W/g, '')}@exemple.test`, phone: `+2417760${Math.floor(1000 + Math.random() * 8999)}`, internalNotes: null, source: 'counter',
  });
  await setMarketingPreferences(customerId, consent, 'test');
  await saveVehicleForCustomer(root, customerId, null, {
    nickname: 'La familiale', makeId: null, modelId: null, engineId: null, makeText: 'Toyota', modelText: 'Corolla', year: 2015, fuel: null, registrationPlate: null, vin: null, mileage: null,
  });
  const [vehicle] = await listCustomerVehicles(customerId);
  return { customerId, vehicleId: vehicle!.id };
}

const sentFor = (customerId: string) =>
  getDb().select().from(notifications).where(eq(notifications.customerId, customerId)).then((rows) => rows.filter((r) => r.eventCode === 'marketing.maintenance_due'));

afterAll(async () => {
  await getDb().delete(siteSettings).where(inArray(siteSettings.key, ['marketing.maintenance_reminder_days']));
});

describe('entretiens à prévoir', () => {
  it('planifie, rappelle une seule fois dans la fenêtre, selon le consentement de chaque canal', async () => {
    const a = await customerWithVehicle('Entretien Email', { email: true, sms: false });
    const b = await customerWithVehicle('Entretien Refus', { email: false, sms: false });

    await expect(planMaintenance(root, a.vehicleId, { task: 'Vidange', dueDate: inDays(-1) })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const soon = await planMaintenance(root, a.vehicleId, { task: 'Vidange', dueDate: inDays(3), dueMileage: 120_000 });
    const later = await planMaintenance(root, a.vehicleId, { task: 'Courroie de distribution', dueDate: inDays(200) });
    const refused = await planMaintenance(root, b.vehicleId, { task: 'Freins', dueDate: inDays(2) });

    // Sans délai paramétré : aucun rappel.
    expect(await sendMaintenanceReminders()).toBe(0);
    await updateSetting('marketing.maintenance_reminder_days', 7, toAuditActor(root));
    await sendMaintenanceReminders();

    const sent = await sentFor(a.customerId);
    expect(sent).toEqual([expect.objectContaining({ channel: 'email' })]);
    expect(sent[0]!.payload).toMatchObject({ vehicle: 'La familiale', task: 'Vidange (ou à 120 000 km)' });
    expect(await sentFor(b.customerId)).toHaveLength(0);

    const rows = await getDb().select().from(maintenanceReminders).where(inArray(maintenanceReminders.id, [soon, later, refused]));
    const status = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    // Une échéance sans consentement est marquée traitée pour ne pas être réexaminée chaque jour.
    expect(status).toEqual({ [soon]: 'reminded', [later]: 'planned', [refused]: 'reminded' });

    // Jamais deux rappels pour la même échéance.
    await sendMaintenanceReminders();
    expect(await sentFor(a.customerId)).toHaveLength(1);

    // Vue client : seulement les échéances à suivre.
    await closeMaintenance(root, soon, 'done');
    await expect(closeMaintenance(root, soon, 'cancelled')).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect((await listMaintenance(a.vehicleId, { open: true })).map((r) => r.id)).toEqual([later]);
    expect(await listMaintenance(a.vehicleId)).toHaveLength(2);
  });

  it('n’envoie pas les échéances trop anciennes', async () => {
    const c = await customerWithVehicle('Entretien Ancien', { email: true, sms: true });
    const id = await planMaintenance(root, c.vehicleId, { task: 'Pneus', dueDate: inDays(10) });
    await getDb().update(maintenanceReminders).set({ dueDate: inDays(-45) }).where(eq(maintenanceReminders.id, id));
    await updateSetting('marketing.maintenance_reminder_days', 7, toAuditActor(root));
    await sendMaintenanceReminders();
    expect(await sentFor(c.customerId)).toHaveLength(0);
  });
});
