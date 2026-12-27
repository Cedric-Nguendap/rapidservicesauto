import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

const card = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

/** Client professionnel autorisé au paiement différé : vente sur compte, facture à la remise, acompte, historique. */
test('vente à crédit : client professionnel, facture à la remise, acompte et historique', async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);
  const company = `Flotte E2E ${Date.now().toString(36)}`;
  const phone = fictivePhone();

  // Professionnel : la raison sociale suffit, la personne à contacter est facultative.
  await admin.goto('/admin/clients/nouveau');
  await hydrated(admin);
  await admin.selectOption('[name=type]', 'business');
  await expect(admin.getByLabel('Personne à contacter')).not.toHaveAttribute('required', '');
  await admin.fill('[name=companyName]', company);
  await admin.fill('[name=phone]', phone);
  await admin.getByRole('button', { name: 'Enregistrer' }).click();
  await admin.waitForURL(/\/admin\/clients\/[0-9a-f-]{36}$/);
  await hydrated(admin);
  const customerUrl = admin.url();
  await expect(admin.getByRole('heading', { name: company, level: 1 })).toBeVisible();

  // Autorisation : plafond 100 000, paiement à 20 jours.
  const credit = card(admin, 'Paiement différé');
  await credit.getByLabel('Autoriser le paiement différé (vente à crédit)').check();
  await credit.getByLabel('Plafond d’encours (FCFA)').fill('100000');
  await credit.getByLabel('Délai de paiement (jours)').fill('20');
  await credit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(feedback(admin).filter({ hasText: 'Paiement différé autorisé.' })).toBeVisible();

  // Vente au comptoir sur compte, remise tout de suite, avec le bon de commande du client.
  await admin.goto('/admin/commandes/nouvelle');
  await hydrated(admin);
  await admin.fill('input[placeholder^="Client existant"]', phone.replace(/\s/g, '').slice(-6));
  await admin.locator('ul button').filter({ hasText: company }).click();
  await admin.fill('input[placeholder^="Ajouter"]', 'amortisseur');
  await admin.locator('ul button').filter({ hasText: 'en stock' }).filter({ hasNotText: /\b0 en stock/ }).first().click();
  await admin.getByLabel('Sur compte : paiement à 20 jours').check();
  await admin.check('[name=handOver]');
  await admin.fill('[name=purchaseOrderNumber]', 'BC-E2E-42');
  await admin.getByRole('button', { name: 'Enregistrer la commande' }).click();
  await admin.waitForURL(/\/admin\/commandes\/[0-9a-f-]{36}/);
  await hydrated(admin);
  const orderNumber = (await admin.getByRole('heading', { level: 1 }).innerText()).match(/[A-Z]+-\d{4}-\d+/)?.[0] ?? '';
  await expect(admin.getByText('Terminée').first()).toBeVisible();

  // Facture émise d'office ; acompte de 5 000 FCFA.
  const sale = card(admin, 'Vente à crédit');
  await expect(sale.getByText(/FAC-\d{4}-\d{6}/)).toBeVisible();
  await expect(sale.getByText(/^Reste \d/)).toBeVisible();
  await sale.getByLabel('Montant (FCFA)').fill('5000');
  await sale.getByRole('button', { name: 'Encaisser' }).click();
  await expect(feedback(admin).filter({ hasText: /Acompte de 5\s000\sFCFA encaissé : reçu émis, reste/ })).toBeVisible();

  // Historique : la commande figure dans « Non payées » avec son reste, pas dans « Payées ».
  await admin.goto(`${customerUrl}?historique=commandes&paiement=impayees`);
  const history = card(admin, 'Historique');
  await expect(history.getByText('Visites atelier')).toBeVisible();
  const row = history.getByRole('row').filter({ hasText: orderNumber });
  await expect(row).toBeVisible();
  await expect(row.getByText(/^Reste \d/)).toBeVisible();
  await history.getByRole('link', { name: 'Payées', exact: true }).click();
  await expect(history.getByText('Aucune prestation payée')).toBeVisible();
  await history.getByRole('link', { name: /^Factures \(1\)$/ }).click();
  await expect(history.getByRole('row').filter({ hasText: /FAC-\d{4}-\d{6}/ })).toHaveCount(0);
  errors.assertNone();
});
