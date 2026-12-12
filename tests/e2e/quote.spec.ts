import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Demande de devis en ligne, devis établi et envoyé par le garage, accepté par le client depuis son lien. */
test('devis atelier : demande, établissement, envoi, acceptation en ligne', async ({ browser }) => {
  const guest = await (await browser.newContext()).newPage();
  const guestErrors = trackPageErrors(guest);
  await guest.goto('/garage/devis');
  await hydrated(guest);
  await guest.fill('[name=name]', 'Client devis E2E');
  await guest.fill('[name=phone]', fictivePhone());
  await guest.fill('[name=vehicle]', 'Toyota Hilux 2018 (fictif)');
  await guest.fill('[name=message]', 'Bruit au freinage à l’avant (demande fictive).');
  await guest.getByRole('button', { name: 'Envoyer ma demande' }).click();
  const sent = feedback(guest).filter({ hasText: /Demande DEM-\d{4}-\d{6} envoyée/ });
  await expect(sent).toBeVisible();
  const requestNumber = (await sent.textContent())!.match(/DEM-\d{4}-\d{6}/)![0];

  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const adminErrors = trackPageErrors(admin);
  await admin.goto(`/admin/demandes?statut=toutes&q=${requestNumber}`);
  await admin.getByRole('link', { name: new RegExp(requestNumber) }).click();
  await admin.getByRole('link', { name: 'Établir un devis' }).click();
  await admin.waitForURL(/\/admin\/devis\/nouveau\?demande=/);
  await expect(admin.locator('[name=contactName]')).toHaveValue('Client devis E2E');
  await admin.fill('[name=validUntil]', inDays(15));
  await admin.getByRole('button', { name: 'Créer le brouillon' }).click();
  await admin.waitForURL(/\/admin\/devis\/[0-9a-f-]{36}$/);
  await hydrated(admin);

  await admin.getByRole('button', { name: 'Main-d’œuvre' }).click();
  await admin.getByLabel('Désignation de la ligne 1').fill('Remplacement plaquettes avant');
  await admin.getByLabel('Quantité de la ligne 1').fill('1,5');
  await admin.getByLabel('Prix unitaire de la ligne 1').fill('10000');
  await admin.getByRole('button', { name: 'Pièce hors catalogue' }).click();
  await admin.getByLabel('Désignation de la ligne 2').fill('Jeu de plaquettes (fictif)');
  await admin.getByLabel('Quantité de la ligne 2').fill('1');
  await admin.getByLabel('Prix unitaire de la ligne 2').fill('25000');
  await expect(admin.getByText('40 000 FCFA').first()).toBeVisible();
  await admin.getByRole('button', { name: 'Enregistrer et envoyer au client' }).click();
  await expect(feedback(admin).filter({ hasText: 'Devis envoyé' })).toBeVisible();
  await expect(admin.getByText('Envoyé', { exact: true })).toBeVisible();
  const link = await admin.locator('[name=url]').inputValue();
  expect(link).toMatch(/\/devis\/DEV-\d{4}-\d{6}\?t=/);
  adminErrors.assertNone();

  await guest.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(guest.getByRole('heading', { name: 'Devis atelier' })).toBeVisible();
  await expect(guest.getByText('Remplacement plaquettes avant')).toBeVisible();
  await hydrated(guest);
  await guest.getByRole('button', { name: 'Accepter le devis' }).click();
  await expect(feedback(guest).filter({ hasText: 'Devis accepté' }).first()).toBeVisible();
  await expect(guest.getByText('Accepté', { exact: true })).toBeVisible();
  const pdf = await guest.request.get(await guest.getByRole('link', { name: 'Télécharger le PDF' }).getAttribute('href') as string);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  guestErrors.assertNone();

  await admin.reload();
  await expect(admin.getByText('Accepté', { exact: true }).first()).toBeVisible();
  await expect(admin.getByText(/en ligne/)).toBeVisible();
});
