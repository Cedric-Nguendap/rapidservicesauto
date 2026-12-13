import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, hydrated, trackPageErrors } from './helpers';

/** Fournisseur, bon de commande, envoi puis réception : le stock augmente ; le bon se télécharge en PDF. */
test('achats : fournisseur, bon de commande, réception en stock', async ({ browser }) => {
  test.setTimeout(300_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);
  const code = `E2E-${Date.now().toString(36).toUpperCase()}`;

  await admin.goto('/admin/fournisseurs/nouveau');
  await hydrated(admin);
  await admin.getByLabel('Nom').fill(`Fournisseur ${code} (fictif)`);
  await admin.getByLabel('Code').fill(code);
  await admin.getByLabel('Délai de livraison (jours)').fill('4');
  await admin.getByRole('button', { name: 'Créer le fournisseur' }).click();
  await admin.waitForURL(/\/admin\/fournisseurs\/[0-9a-f-]{36}$/);
  await hydrated(admin);

  await admin.getByRole('button', { name: 'Nouveau bon de commande' }).click();
  await admin.waitForURL(/\/admin\/achats\/[0-9a-f-]{36}$/);
  await hydrated(admin);
  await admin.getByPlaceholder('Ajouter un article : nom, SKU, référence OEM').fill('DEMO');
  await admin.getByRole('button', { name: /en stock/ }).first().click();
  await admin.getByLabel('Quantité').fill('3');
  await admin.getByLabel('Coût unitaire').fill('5000');
  await expect(admin.getByText('15 000 FCFA').first()).toBeVisible();
  await admin.getByRole('button', { name: 'Enregistrer et marquer envoyé' }).click();
  await expect(feedback(admin).filter({ hasText: 'marqué envoyé' })).toBeVisible();
  await expect(admin.getByText('Envoyé', { exact: true }).first()).toBeVisible();

  await admin.getByRole('button', { name: 'Enregistrer la réception' }).click();
  await expect(feedback(admin).filter({ hasText: /Réception BR-\d{4}-\d{6} enregistrée/ })).toBeVisible();
  await expect(admin.getByText('Reçu', { exact: true }).first()).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Réceptions (1)' })).toBeVisible();

  // Le bon se télécharge en PDF, à transmettre au fournisseur.
  const [download] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('link', { name: 'Télécharger le PDF' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^BC-\d{4}-\d{6}\.pdf$/);

  await admin.goto('/admin/achats/reappro');
  await expect(admin.getByRole('heading', { name: 'Fournisseurs et achats' })).toBeVisible();
  errors.assertNone();
});
