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

  await page.context().storageState({ path: ADMIN_STATE });
});
