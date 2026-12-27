import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, fictivePhone, hydrated, trackPageErrors } from './helpers';

const search = async (page: Page, q: string) => {
  const box = page.getByRole('searchbox', { name: 'Rechercher dans le back-office' });
  await box.fill(q);
  await box.press('Enter');
};

/** Barre du haut : un numéro de bon de commande client regroupe ses documents, un numéro RSA ouvre sa fiche. */
test('recherche globale par bon de commande client et par numéro émis', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);
  const po = `BC-E2E-${Date.now().toString(36).toUpperCase()}`;

  await admin.goto('/admin/commandes/nouvelle');
  await hydrated(admin);
  await admin.fill('[name=contactName]', 'Entreprise Recherche E2E');
  await admin.fill('[name=contactPhone]', fictivePhone());
  await admin.fill('input[placeholder^="Ajouter"]', 'plaquettes');
  await admin.locator('ul button').filter({ hasText: 'en stock' }).filter({ hasNotText: /\b0 en stock/ }).first().click();
  await admin.fill('[name=purchaseOrderNumber]', po);
  await admin.getByRole('button', { name: 'Enregistrer la commande' }).click();
  await admin.waitForURL(/\/admin\/commandes\/[0-9a-f-]{36}/);
  const orderUrl = admin.url();
  const number = (await admin.getByRole('heading', { level: 1 }).innerText()).trim();
  expect(number).toMatch(/^CMD-/);

  // Numéro du client, en minuscules : carte du dossier + badge sur la commande.
  await search(admin, po.toLowerCase());
  await admin.waitForURL(/\/admin\/recherche/);
  const folder = admin.locator('section').filter({ has: admin.getByRole('heading', { name: `Bon de commande client « ${po} »` }) });
  await expect(folder).toBeVisible();
  await expect(folder.getByRole('link', { name: new RegExp(number) })).toBeVisible();
  await expect(admin.getByText(`BC client ${po}`)).toBeVisible();
  await admin.screenshot({ path: 'test-results/recherche-bc-client.png', fullPage: true });

  // Notre numéro, saisi en entier : ouverture directe de la commande.
  await search(admin, number);
  await admin.waitForURL(orderUrl);
  await expect(admin.getByRole('heading', { level: 1 })).toHaveText(number);
  errors.assertNone();
});
