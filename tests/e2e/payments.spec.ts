import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

const card = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

/** Commande réglée en plusieurs fois : acompte à la commande, demande Mobile Money, solde au comptoir, reçus. */
test('paiement partiel d’une commande : acompte, Mobile Money, solde et reçus', async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const errors = trackPageErrors(admin);

  // Commande au comptoir avec un acompte de 10 000 FCFA ; les articles restent au garage.
  await admin.goto('/admin/commandes/nouvelle');
  await hydrated(admin);
  await admin.fill('[name=contactName]', 'Client Acompte E2E');
  await admin.fill('[name=contactPhone]', fictivePhone());
  await admin.fill('input[placeholder^="Ajouter"]', 'plaquettes');
  await admin.locator('ul button').filter({ hasText: 'en stock' }).filter({ hasNotText: /\b0 en stock/ }).first().click();
  await admin.selectOption('[name=collect]', 'cash_counter');
  await admin.fill('[name=collectAmount]', '10000');
  await admin.getByRole('button', { name: 'Enregistrer la commande' }).click();
  await admin.waitForURL(/\/admin\/commandes\/[0-9a-f-]{36}/);
  await hydrated(admin);
  await expect(admin.getByText('Acompte versé').first()).toBeVisible();

  const actions = card(admin, 'Actions');
  await expect(actions.getByText(/^Reste \d/)).toBeVisible();
  // Demande Mobile Money d'un second acompte (prestataire simulé : le numéro fictif valide le paiement).
  await actions.getByText('Demander un paiement Mobile Money').click();
  await actions.getByLabel('Numéro Mobile Money du client').fill('+24174345678');
  await actions.getByLabel('Montant demandé (FCFA)').fill('5000');
  await actions.getByRole('button', { name: 'Envoyer la demande' }).click();
  await expect(feedback(admin).filter({ hasText: /Demande envoyée/ })).toBeVisible();
  const payments = card(admin, 'Paiements');
  await payments.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await expect(feedback(admin).filter({ hasText: 'Paiement confirmé.' })).toBeVisible();

  // Solde au comptoir : le montant proposé est le reste.
  await admin.reload();
  await hydrated(admin);
  await card(admin, 'Actions').getByRole('button', { name: 'Encaisser' }).click();
  await expect(feedback(admin).filter({ hasText: /commande réglée/ })).toBeVisible();
  await expect(admin.getByText('Payée', { exact: true }).first()).toBeVisible();
  // Trois paiements, chacun avec son reçu.
  await expect(card(admin, 'Paiements').getByText(/REC-\d{4}-\d{6}/)).toHaveCount(3);
  errors.assertNone();
});
