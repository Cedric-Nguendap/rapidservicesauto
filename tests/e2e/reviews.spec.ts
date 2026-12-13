import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

/**
 * Avis client : un client inscrit commande une pièce, la reçoit, donne son avis ;
 * l'équipe le publie et il apparaît sur la fiche produit (prénom + initiale, achat vérifié).
 */
test('avis : achat vérifié, modération puis publication', async ({ browser }) => {
  test.setTimeout(300_000);
  const customer = await (await browser.newContext()).newPage();
  const errors = trackPageErrors(customer);
  const suffix = Date.now().toString(36).toUpperCase();

  // 1. Inscription (la vérification du téléphone n'est pas nécessaire pour commander).
  await customer.goto('/inscription');
  await hydrated(customer);
  await customer.getByLabel('Nom et prénom').fill(`Avis Testeur${suffix}`);
  await customer.getByLabel('Téléphone').fill(fictivePhone());
  await customer.getByLabel('Mot de passe').fill(`Motdepasse-${suffix}-fictif`);
  await customer.check('[name=terms]');
  await customer.getByRole('button', { name: 'Créer mon compte' }).click();
  await customer.waitForURL((u) => !u.pathname.startsWith('/inscription'));

  // 2. Avant achat : pas de formulaire d'avis.
  await customer.goto('/boutique');
  const productLink = customer.locator('article').filter({ hasText: 'En stock' }).first().locator('a[href^="/produits/"]').first();
  const productPath = (await productLink.getAttribute('href'))!.split('?')[0]!;
  await customer.goto(`${productPath}#avis`);
  await hydrated(customer);
  await expect(customer.getByText('Vous pourrez donner votre avis une fois cette pièce reçue')).toBeVisible();

  // 3. Commande en retrait, remise par l'équipe.
  await customer.getByRole('button', { name: 'Ajouter au panier' }).click();
  await expect(feedback(customer).first()).toBeVisible();
  await customer.goto('/panier');
  await customer.getByText('Passer la commande').click();
  await customer.waitForURL('**/commande');
  if (!(await customer.inputValue('[name=contactName]'))) await customer.fill('[name=contactName]', `Avis Testeur${suffix}`);
  if (!(await customer.inputValue('[name=contactPhone]'))) await customer.fill('[name=contactPhone]', fictivePhone());
  await customer.check('input[name=fulfillmentMethod][value=pickup]');
  const counter = customer.locator('input[name=paymentMethod][value=cash_counter]');
  if (await counter.count()) await counter.check();
  await customer.check('[name=terms]');
  await customer.getByRole('button', { name: 'Confirmer la commande' }).click();
  await customer.waitForURL(/\/commande\/CMD-\d{4}-\d{6}/);
  const number = (await customer.getByRole('heading', { level: 1 }).innerText()).trim();

  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const adminErrors = trackPageErrors(admin);
  await admin.goto(`/admin/recherche?q=${number}`);
  await admin.waitForURL(/\/admin\/commandes\/[0-9a-f-]{36}/);
  await admin.getByRole('button', { name: 'Commencer la préparation' }).click();
  await admin.getByRole('button', { name: 'Prête au retrait' }).click();
  await expect(admin.locator('[name=code]')).toBeVisible();
  await customer.reload();
  await admin.fill('[name=code]', (await customer.locator('.chamfer .font-mono').first().innerText()).trim());
  await admin.selectOption('[name=collect]', 'cash_counter');
  await admin.getByRole('button', { name: 'Remettre au client' }).click();
  await expect(admin.getByText('Terminée').first()).toBeVisible();

  // 4. Le client donne son avis.
  const body = `Pièce conforme, montage facile (avis E2E ${suffix}).`;
  await customer.goto(`${productPath}#avis`);
  await hydrated(customer);
  await customer.locator('label').filter({ has: customer.getByRole('radio', { name: /^4 sur 5/ }) }).click();
  await expect(customer.getByRole('radio', { name: /^4 sur 5/ })).toBeChecked();
  await customer.getByLabel('Votre avis').fill(body);
  await customer.getByRole('button', { name: 'Publier mon avis' }).click();
  await expect(customer.getByText('En attente de relecture')).toBeVisible({ timeout: 60_000 }); // 1re compilation de l'action en dev
  errors.assertNone();

  // 5. L'équipe publie l'avis.
  await admin.goto(`/admin/avis?q=${suffix}`);
  const card = admin.locator('li').filter({ hasText: body });
  await card.getByRole('button', { name: 'Publier' }).click();
  await expect(feedback(admin).filter({ hasText: 'Avis publié' })).toBeVisible();
  adminErrors.assertNone();

  // 6. Visible publiquement, sans le nom complet.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${productPath}#avis`);
  await expect(visitor.getByText(body)).toBeVisible();
  await expect(visitor.getByText(`Avis T. ·`, { exact: false }).first()).toBeVisible();
  await expect(visitor.getByText('Achat vérifié').first()).toBeVisible();
});
