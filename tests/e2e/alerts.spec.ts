import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

/**
 * Alertes temps réel : le back-office est ouvert ; un client envoie une demande depuis le site ;
 * l'alerte apparaît aussitôt à l'écran (carte + cloche), sans recharger la page.
 */
test('alerte en direct au back-office quand un client envoie une demande', async ({ browser }) => {
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  await adminContext.grantPermissions(['notifications']);
  const admin = await adminContext.newPage();
  const adminErrors = trackPageErrors(admin);
  await admin.goto('/admin/planning');
  await hydrated(admin);

  // Activation en un clic, proposée au premier passage sur cet ordinateur.
  const activation = admin.getByRole('region', { name: 'Activer les alertes' });
  await expect(activation).toBeVisible();
  await activation.getByRole('button', { name: 'Activer les alertes' }).click();
  await expect(activation).toBeHidden();

  const bell = admin.getByRole('button', { name: /^Alertes/ });
  await bell.click();
  await expect(admin.getByRole('dialog', { name: 'Alertes' }).getByText('En direct')).toBeVisible({ timeout: 30_000 });
  await bell.click();

  const guest = await (await browser.newContext()).newPage();
  await guest.goto('/garage/devis');
  await hydrated(guest);
  await guest.fill('[name=name]', 'Client alerte E2E');
  await guest.fill('[name=phone]', fictivePhone());
  await guest.fill('[name=vehicle]', 'Kia Picanto 2020 (fictif)');
  await guest.fill('[name=message]', 'Vidange à prévoir (demande fictive).');
  await guest.getByRole('button', { name: 'Envoyer ma demande' }).click();
  const sent = feedback(guest).filter({ hasText: /Demande DEM-\d{4}-\d{6} envoyée/ });
  await expect(sent).toBeVisible();
  const number = (await sent.textContent())!.match(/DEM-\d{4}-\d{6}/)![0];

  // Carte à l'écran et compteur de la cloche, sans rechargement.
  const card = admin.getByRole('status').filter({ hasText: number });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(bell).toHaveAttribute('aria-label', /non lue/);
  await expect(admin).toHaveTitle(/^\(\d+\) /);

  // Le panneau liste l'alerte et la marque comme lue ; un clic mène à la demande.
  await bell.click();
  const panel = admin.getByRole('dialog', { name: 'Alertes' });
  await expect(bell).toHaveAttribute('aria-label', 'Alertes');
  await panel.getByRole('link', { name: new RegExp(number) }).click();
  await admin.waitForURL(/\/admin\/demandes\/[0-9a-f-]{36}$/);
  await expect(admin.getByText(number).first()).toBeVisible();

  adminErrors.assertNone();
  await adminContext.close();
});
