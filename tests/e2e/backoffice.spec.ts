import { expect, test } from '@playwright/test';
import { ADMIN_STATE, hydrated, trackPageErrors, yearToDate } from './helpers';

test.use({ storageState: ADMIN_STATE });

test.describe('back-office', () => {
  test('tableau de bord et recherche globale (Ctrl K)', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto('/admin');
    await hydrated(page);
    await expect(page.getByText(/Chiffre d’affaires|Encaissements/).first()).toBeVisible();

    await page.locator('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+k');
    await expect(page.locator('[name=q]').first()).toBeFocused();
    await page.keyboard.type('filtre');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/admin\/recherche\?q=filtre/);
    await expect(page.getByText(/Filtre/).first()).toBeVisible();
    errors.assertNone();
  });

  test('vente au comptoir remise immédiatement', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto('/admin/commandes/nouvelle');
    await hydrated(page);
    await page.fill('[name=contactName]', 'Client Comptoir E2E');
    await page.fill('[name=contactPhone]', '077 44 55 66');
    await page.fill('input[placeholder^="Ajouter"]', 'amortisseur'); // Article bien approvisionné dans les données de démonstration.
    await page.locator('ul button').filter({ hasText: 'en stock' }).filter({ hasNotText: /\b0 en stock/ }).first().click();
    await page.selectOption('[name=collect]', 'cash_counter');
    await page.check('[name=handOver]');
    await page.getByRole('button', { name: 'Enregistrer la commande' }).click();
    await page.waitForURL(/\/admin\/commandes\/[0-9a-f-]{36}/);
    await expect(page.getByText('Terminée').first()).toBeVisible();
    await expect(page.getByText(/REC-\d{4}-\d{6}/).first()).toBeVisible();
    errors.assertNone();
  });

  test('exports de rapports', async ({ page }) => {
    await page.goto('/admin/rapports');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const csv = await page.request.get(`/api/admin/rapports/commandes?${yearToDate()}&format=csv`);
    expect(csv.status()).toBe(200);
    expect(csv.headers()['content-type']).toContain('text/csv');
    expect(await csv.text()).toContain('CMD-');
    const xlsx = await page.request.get(`/api/admin/rapports/paiements?${yearToDate()}&format=xlsx`);
    expect(xlsx.status()).toBe(200);
    const unknown = await page.request.get(`/api/admin/rapports/inconnu?${yearToDate()}`);
    expect(unknown.status()).toBe(400);
  });
});
