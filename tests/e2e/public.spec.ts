import { expect, test } from '@playwright/test';
import { trackPageErrors, yearToDate } from './helpers';

test.describe('pages publiques', () => {
  test('accueil, boutique et fiche produit', async ({ page }) => {
    const errors = trackPageErrors(page);
    const home = await page.goto('/');
    expect(home?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.goto('/boutique');
    const card = page.locator('article').filter({ hasText: 'En stock' }).first();
    await expect(card).toBeVisible();
    await card.locator('a').first().click();
    await page.waitForURL(/\/produits\//);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText(/FCFA/).first()).toBeVisible();
    errors.assertNone();
  });

  test('en-têtes de sécurité', async ({ request }) => {
    const res = await request.get('/');
    const h = res.headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['x-powered-by']).toBeUndefined();
  });

  test('page introuvable', async ({ page }) => {
    const res = await page.goto('/produits/n-existe-pas-du-tout');
    expect(res?.status()).toBe(404);
  });

  test('le back-office exige une connexion', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/connexion/);
  });

  test("un document n'est pas accessible sans droit", async ({ request }) => {
    const res = await request.get('/api/documents/recu/00000000-0000-7000-8000-000000000000');
    expect(res.status()).toBe(404);
    const report = await request.get(`/api/admin/rapports/commandes?${yearToDate()}`);
    expect(report.status()).toBe(401);
  });
});
