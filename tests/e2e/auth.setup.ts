import { expect, test as setup } from '@playwright/test';
import { ADMIN_STATE } from './helpers';

/**
 * Connexion de l'administrateur (ADMIN_EMAIL / ADMIN_PASSWORD) et réglages nécessaires
 * aux scénarios : le paiement à la caisse doit être proposé aux clients.
 */
setup('connexion administrateur', async ({ page }) => {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) throw new Error('ADMIN_EMAIL et ADMIN_PASSWORD doivent être définis (fichier .env).');

  await page.goto('/connexion');
  await page.fill('[name=identifier]', email);
  await page.fill('[name=password]', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/connexion'));
  await page.goto('/admin');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await page.goto('/admin/parametres');
  const counter = page.locator('[name=cashAtCounter]');
  if (!(await counter.isChecked())) {
    await counter.check({ force: true });
    await page.locator('form').filter({ has: counter }).locator('button[type=submit]').click();
    await expect(page.locator('[role=status]')).toBeVisible();
  }

  // Prise de rendez-vous en ligne : réglages minimaux s'ils ne sont pas encore renseignés.
  const slot = page.locator('[name="garage.slot_minutes"]');
  if (!(await slot.inputValue())) {
    const garage = page.locator('form').filter({ has: slot });
    await slot.fill('30');
    await garage.locator('[name="garage.min_notice_hours"]').fill('2');
    await garage.locator('[name="garage.max_days_ahead"]').fill('30');
    await garage.locator('button[type=submit]').click();
    await expect(page.locator('[role=status]').first()).toBeVisible();
  }

  // Demandes de retour en ligne (scénario commande + retour).
  const returnsWindow = page.locator('[name="returns.window_days"]');
  if (!(await returnsWindow.inputValue())) {
    await returnsWindow.fill('14');
    await page.locator('form').filter({ has: returnsWindow }).locator('button[type=submit]').click();
    await expect(page.locator('[role=status]').first()).toBeVisible();
  }

  // Facturation (scénario intervention) : raison sociale, mentions légales, puis activation.
  for (const [name, value] of [['company.legal_name', 'Garage de test (fictif)'], ['billing.legal_mentions', 'Mentions fictives de test.']] as const) {
    const field = page.locator(`[name="${name}"]`);
    if (await field.inputValue()) continue;
    await field.fill(value);
    await page.locator('form').filter({ has: field }).locator('button[type=submit]').click();
    await expect(page.locator('[role=status]').first()).toBeVisible();
    await page.reload();
  }
  const invoices = page.locator('[name="billing.invoices_enabled"][type=checkbox]');
  if (!(await invoices.isChecked())) {
    await invoices.check({ force: true });
    await page.locator('form').filter({ has: invoices }).locator('button[type=submit]').click();
    await expect(page.locator('[role=status]').first()).toBeVisible();
  }

  await page.context().storageState({ path: ADMIN_STATE });
});
