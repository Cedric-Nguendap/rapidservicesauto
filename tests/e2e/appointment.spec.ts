import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors, confirmDialog } from './helpers';

/** Rendez-vous pris en ligne par un invité, confirmé par le garage, puis annulé par le client. */
test('rendez-vous en ligne : demande, confirmation, annulation', async ({ browser }) => {
  const guest = await (await browser.newContext()).newPage();
  const guestErrors = trackPageErrors(guest);
  await guest.goto('/garage/rendez-vous');
  await guest.locator('input[name=prestation]').first().check();
  await guest.getByRole('button', { name: 'Voir les créneaux' }).click();
  await guest.waitForURL(/prestation=/);
  await hydrated(guest);
  await guest.locator('input[name=startsAt]').first().locator('xpath=..').click();
  await guest.fill('[name=contactName]', 'Client RDV E2E');
  await guest.fill('[name=contactPhone]', fictivePhone());
  await guest.fill('[name=vehicleText]', 'Toyota Hilux 2018 (fictif)');
  await guest.getByRole('button', { name: 'Envoyer la demande' }).click();
  await guest.waitForURL(/\/rendez-vous\/RDV-\d{4}-\d{6}/);
  await expect(guest.getByText('Demande envoyée')).toBeVisible();
  const number = guest.url().match(/RDV-\d{4}-\d{6}/)![0];
  const link = guest.url().replace(/&nouveau=1$/, '');

  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const adminErrors = trackPageErrors(admin);
  await admin.goto('/admin/rendez-vous?vue=a_traiter');
  await admin.getByRole('link', { name: new RegExp(number) }).click();
  await admin.waitForURL(/\/admin\/rendez-vous\/[0-9a-f-]{36}/);
  await hydrated(admin);
  await admin.getByRole('button', { name: 'Confirmer le rendez-vous' }).click();
  // Le message reste visible même si le formulaire de confirmation disparaît.
  await expect(feedback(admin).filter({ hasText: 'Rendez-vous confirmé' })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Véhicule arrivé' })).toBeVisible();
  adminErrors.assertNone();

  await guest.goto(link);
  await expect(guest.getByText('Confirmé', { exact: true })).toBeVisible();
  await guest.getByRole('button', { name: 'Annuler le rendez-vous' }).click();
  await confirmDialog(guest);
  await expect(guest.getByText('Annulé', { exact: true })).toBeVisible();
  guestErrors.assertNone();
});