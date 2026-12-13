import { expect, test } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, trackPageErrors } from './helpers';

/**
 * Parcours complet d'une commande en retrait payée à la caisse :
 * client invité → préparation → remise au comptoir avec le code → reçu → suivi.
 */
test('commande invité en retrait, traitée jusqu’à la remise', async ({ browser }) => {
  const phone = fictivePhone();

  // 1. Le client invité commande.
  const guest = await (await browser.newContext()).newPage();
  const guestErrors = trackPageErrors(guest);
  await guest.goto('/boutique');
  await guest.locator('article').filter({ hasText: 'En stock' }).first().locator('button[type=submit]').click();
  await expect(feedback(guest).first()).toBeVisible();
  await guest.goto('/panier');
  await guest.getByText('Passer la commande').click();
  await guest.waitForURL('**/commande');
  await guest.fill('[name=contactName]', 'Client E2E Fictif');
  await guest.fill('[name=contactPhone]', phone);
  await guest.check('input[name=fulfillmentMethod][value=pickup]');
  const counter = guest.locator('input[name=paymentMethod][value=cash_counter]');
  if (await counter.count()) await counter.check();
  await guest.check('[name=terms]');
  await guest.getByRole('button', { name: 'Confirmer la commande' }).click();
  await guest.waitForURL(/\/commande\/CMD-\d{4}-\d{6}/);
  const number = (await guest.getByRole('heading', { level: 1 }).innerText()).trim();
  const orderUrl = guest.url();
  // Le code de retrait n'est communiqué qu'une fois la commande prête.
  await expect(guest.getByText('Code de retrait')).toHaveCount(0);
  guestErrors.assertNone();

  // 2. L'équipe prépare puis remet la commande.
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE })).newPage();
  const adminErrors = trackPageErrors(admin);
  await admin.goto(`/admin/recherche?q=${number}`);
  await admin.waitForURL(/\/admin\/commandes\/[0-9a-f-]{36}/);
  await admin.getByRole('button', { name: 'Commencer la préparation' }).click();
  await expect(admin.getByRole('button', { name: 'Prête au retrait' })).toBeVisible();
  await admin.getByRole('button', { name: 'Prête au retrait' }).click();
  await expect(admin.locator('[name=code]')).toBeVisible();

  await guest.reload();
  const code = (await guest.locator('.chamfer .font-mono').first().innerText()).trim();
  expect(code).toMatch(/^\d{6}$/);

  await admin.fill('[name=code]', code === '000000' ? '111111' : '000000');
  await admin.getByRole('button', { name: 'Remettre au client' }).click();
  await expect(admin.locator('[role=alert]').first()).toBeVisible();

  await admin.fill('[name=code]', code);
  await admin.selectOption('[name=collect]', 'cash_counter');
  await admin.getByRole('button', { name: 'Remettre au client' }).click();
  await expect(admin.getByText(/REC-\d{4}-\d{6}/).first()).toBeVisible();
  await expect(admin.getByText('Terminée').first()).toBeVisible();
  adminErrors.assertNone();

  // 3. Le client retrouve son reçu et le suivi.
  await guest.goto(orderUrl);
  const receipt = guest.locator('a[href*="/api/documents/recu/"]').first();
  await expect(receipt).toBeVisible();
  const pdf = await guest.request.get((await receipt.getAttribute('href'))!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toContain('application/pdf');
  const withoutToken = await guest.request.get((await receipt.getAttribute('href'))!.replace(/\?t=.*/, ''));
  expect(withoutToken.status()).toBe(404);

  const tracker = await (await browser.newContext()).newPage();
  await tracker.goto('/suivi');
  await tracker.fill('[name=number]', number.toLowerCase());
  await tracker.fill('[name=phone]', `+241 ${phone.replace(/^0/, '')}`);
  await tracker.getByRole('button', { name: 'Voir ma commande' }).click();
  await tracker.waitForURL(new RegExp(`/commande/${number}`));

  // 4. Le client demande un retour ; l'équipe l'accepte, réceptionne la pièce et rembourse.
  await guest.goto(orderUrl);
  await guest.getByRole('link', { name: 'Demander un retour' }).click();
  await guest.waitForURL(/\/retour/);
  await guest.getByLabel(/^Quantité à retourner/).first().fill('1');
  await guest.getByLabel('Raison du retour').fill('Ne correspond pas à mon véhicule (test fictif)');
  await guest.getByRole('button', { name: 'Envoyer la demande' }).click();
  await guest.waitForURL(/retour=RET-\d{4}-\d{6}/);
  const returnNumber = new URL(guest.url()).searchParams.get('retour')!;
  await expect(guest.getByText('Demandé').first()).toBeVisible();
  guestErrors.assertNone();

  await admin.goto(`/admin/retours?q=${returnNumber}`);
  await admin.getByRole('link', { name: returnNumber }).first().click();
  await admin.waitForURL(/\/admin\/retours\/[0-9a-f-]{36}/);
  await admin.getByRole('button', { name: 'Accepter le retour' }).click();
  await expect(admin.getByRole('button', { name: 'Pièces reçues' })).toBeVisible();
  await admin.getByRole('button', { name: 'Pièces reçues' }).click();
  await expect(admin.getByRole('button', { name: 'Rembourser' })).toBeVisible();
  await admin.getByRole('button', { name: 'Rembourser' }).click();
  await expect(admin.getByText('Remboursé').first()).toBeVisible();
  adminErrors.assertNone();
});
