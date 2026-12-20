import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_STATE, feedback, fictivePhone, hydrated, trackPageErrors } from './helpers';

/**
 * Toute l'équipe travaille en même temps, chacun sur son poste (contexte de navigateur séparé) :
 * chaque rôle n'a que ses écrans et ses alertes ; l'administrateur reçoit tout.
 * Comptes créés par `pnpm seed:demo` avec la variable SEED_DEMO_PASSWORD.
 */
const password = process.env.SEED_DEMO_PASSWORD;
test.skip(!password, 'SEED_DEMO_PASSWORD absent : comptes de démonstration inutilisables.');

const TEAM = {
  commercial: { home: '/admin', menu: ['Tableau de bord', 'Hors ligne', 'Commandes', 'Retours', 'Paiements', 'Livraisons', 'Clients', 'Demandes clients', 'Produits', 'Catégories et marques', 'Véhicules', 'Stock', 'Promotions', 'Devis', 'Factures', 'Contenus et pages'] },
  stock: { home: '/admin', menu: ['Tableau de bord', 'Hors ligne', 'Commandes', 'Retours', 'Produits', 'Catégories et marques', 'Véhicules', 'Stock', 'Fournisseurs et achats'] },
  garage: { home: '/admin', menu: ['Tableau de bord', 'Hors ligne', 'Clients', 'Demandes clients', 'Stock', 'Planning', 'Rendez-vous', 'Devis', 'Interventions', 'Prestations', 'Factures'] },
  mecanicien: { home: '/admin/atelier', menu: ['Hors ligne', 'Stock', 'Rendez-vous', 'Mes interventions'] },
  livreur: { home: '/admin/tournees', menu: ['Mes livraisons'] },
  comptable: { home: '/admin', menu: ['Tableau de bord', 'Rapports et exports', 'Hors ligne', 'Commandes', 'Retours', 'Paiements', 'Clients', 'Stock', 'Fournisseurs et achats', 'Devis', 'Factures'] },
} as const;
type Role = keyof typeof TEAM;
const ROLES = Object.keys(TEAM) as Role[];

/** Tous les écrans du menu : ceux qu'un rôle n'a pas doivent lui être refusés, même en tapant l'adresse. */
const SCREENS: Record<string, string> = {
  'Tableau de bord': '/admin', 'Rapports et exports': '/admin/rapports', Commandes: '/admin/commandes', Retours: '/admin/retours', Paiements: '/admin/paiements',
  Livraisons: '/admin/livraisons', 'Mes livraisons': '/admin/tournees', Clients: '/admin/clients', 'Demandes clients': '/admin/demandes', Produits: '/admin/produits',
  'Catégories et marques': '/admin/categories', Véhicules: '/admin/vehicules', Stock: '/admin/stock', 'Fournisseurs et achats': '/admin/fournisseurs', Promotions: '/admin/promotions',
  Planning: '/admin/planning', 'Rendez-vous': '/admin/rendez-vous', Devis: '/admin/devis', Interventions: '/admin/interventions', 'Mes interventions': '/admin/atelier',
  Prestations: '/admin/prestations', Factures: '/admin/factures', 'Contenus et pages': '/admin/contenus', 'Avis clients': '/admin/avis', Notifications: '/admin/notifications',
  'Personnel et rôles': '/admin/personnel', Paramètres: '/admin/parametres', "Journal d'audit": '/admin/audit',
};

interface Workstation { context: BrowserContext; page: Page; errors: ReturnType<typeof trackPageErrors> }
const posts = {} as Record<Role, Workstation>;
let admin: Workstation;

async function station(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<Workstation> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  return { context, page, errors: trackPageErrors(page) };
}

const card = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text });

async function live(page: Page) {
  const bell = page.getByRole('button', { name: /^Alertes/ });
  await bell.click();
  await expect(page.getByRole('dialog', { name: 'Alertes' }).getByText('En direct')).toBeVisible({ timeout: 30_000 });
  await bell.click();
}

/** Titres listés dans la cloche d'un poste, après rechargement (ce que la base renvoie, pas seulement le direct). */
async function inbox(page: Page): Promise<string> {
  await page.reload();
  await hydrated(page);
  await page.getByRole('button', { name: /^Alertes/ }).click();
  const panel = page.getByRole('dialog', { name: 'Alertes' });
  await expect(panel.getByText('En direct')).toBeVisible();
  const text = await panel.innerText();
  await page.keyboard.press('Escape');
  return text;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  admin = await station(browser, { storageState: ADMIN_STATE });
  // Connexions simultanées, un poste par personne.
  await Promise.all(ROLES.map(async (role) => {
    posts[role] = await station(browser);
    const { page } = posts[role];
    await page.goto('/connexion');
    await page.fill('[name=identifier]', `${role}.demo@exemple.test`);
    await page.fill('[name=password]', password!);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => u.pathname === TEAM[role].home);
  }));
});

test.afterAll(async () => {
  for (const { context } of [admin, ...Object.values(posts)]) await context.close();
});

for (const role of ROLES) {
  test(`${role} : seulement ses écrans, aucun lien vers un écran interdit`, async () => {
    const { page, errors } = posts[role];
    const menu = page.getByRole('navigation', { name: /back-office|principal|menu/i }).first();
    const labels = await menu.getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')!));
    expect([...new Set(labels)].sort()).toEqual(TEAM[role].menu.map((m) => (m === 'Hors ligne' ? '/admin/hors-ligne' : SCREENS[m]!)).sort());

    const links = new Set<string>();
    for (const [label, path] of Object.entries(SCREENS)) {
      const allowed = (TEAM[role].menu as readonly string[]).includes(label);
      // Sans tableau de bord, /admin mène à l'espace de travail de la personne.
      // Le responsable du garage suit tout l'atelier : « Mes interventions » le mène à la liste complète.
      const elsewhere = path === '/admin' ? TEAM[role].home : role === 'garage' && path === '/admin/atelier' ? '/admin/interventions' : '/admin/acces-refuse';
      const expected = allowed ? path : elsewhere;
      await page.goto(path);
      // La redirection peut suivre le premier affichage (page envoyée par morceaux).
      await expect.poll(() => new URL(page.url()).pathname, { message: `${role} → ${path}` }).toBe(expected);
      if (!allowed) continue;
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      for (const href of await page.locator('main a[href^="/admin/"]').evaluateAll((all) => all.map((a) => new URL((a as HTMLAnchorElement).href).pathname))) {
        links.add(href.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, '*') === href ? href : `${href.replace(/[0-9a-f]{8}-[0-9a-f-]{27}.*/, '*')} ${href}`);
      }
    }
    // Un exemple de chaque lien rencontré : aucun ne mène à un refus.
    const samples = new Map([...links].map((l) => [l.split(' ')[0]!, l.split(' ').at(-1)!]));
    const refused: string[] = [];
    for (const href of samples.values()) {
      await page.goto(href);
      await page.waitForTimeout(400);
      if (page.url().includes('acces-refuse')) refused.push(href);
    }
    expect(refused).toEqual([]);
    errors.assertNone();
  });
}

test('une demande d’atelier sonne au garage et chez l’administrateur, nulle part ailleurs', async ({ browser }) => {
  await Promise.all([...ROLES.map(async (r) => { await posts[r].page.goto(TEAM[r].home); await hydrated(posts[r].page); await live(posts[r].page); }),
    (async () => { await admin.page.goto('/admin/parametres'); await hydrated(admin.page); await live(admin.page); })()]);

  const guest = await station(browser);
  await guest.page.goto('/garage/devis');
  await hydrated(guest.page);
  await guest.page.fill('[name=name]', 'Client multi-postes');
  await guest.page.fill('[name=phone]', fictivePhone());
  await guest.page.fill('[name=vehicle]', 'Toyota Hilux (fictif)');
  await guest.page.fill('[name=message]', 'Révision (demande fictive).');
  await guest.page.getByRole('button', { name: 'Envoyer ma demande' }).click();
  const sent = feedback(guest.page).filter({ hasText: /Demande DEM-/ });
  await expect(sent).toBeVisible();
  const number = (await sent.textContent())!.match(/DEM-\d{4}-\d{6}/)![0];
  await guest.context.close();

  await expect(card(admin.page, number)).toBeVisible();
  await expect(card(posts.garage.page, number)).toBeVisible();
  for (const role of ROLES.filter((r) => r !== 'garage')) {
    await expect(card(posts[role].page, number)).toHaveCount(0);
    expect(await inbox(posts[role].page), role).not.toContain(number);
  }
});

test('une intervention affectée arrive chez son mécanicien seulement', async () => {
  const { page } = posts.garage;
  await posts.mecanicien.page.goto('/admin/atelier');
  await hydrated(posts.mecanicien.page);
  await live(posts.mecanicien.page);

  await page.goto('/admin/interventions/nouvelle');
  await hydrated(page);
  await page.fill('[name=contactName]', 'Client affectation');
  await page.fill('[name=contactPhone]', fictivePhone());
  await page.fill('[name=vehicleText]', 'Hyundai Tucson (fictif)');
  await page.fill('[name=reportedProblem]', 'Bruit au freinage (fictif)');
  await page.locator('main form button[type=submit]').last().click();
  await page.waitForURL(/\/admin\/interventions\/[0-9a-f-]{36}/);
  const url = new URL(page.url()).pathname;
  const number = (await page.locator('main').getByText(/INT-\d{4}-\d{6}/).first().innerText()).match(/INT-\d{4}-\d{6}/)![0];

  // Pas encore affectée : introuvable pour le mécanicien.
  expect(await (await posts.mecanicien.context.request.get(url)).text()).not.toContain('Client affectation');

  await hydrated(page);
  const assign = page.locator('form').filter({ has: page.locator('[name=userId][required]') });
  await assign.locator('[name=userId]').selectOption({ label: 'Mécanicien Démo' });
  await assign.locator('button[type=submit]').click();

  const mine = card(posts.mecanicien.page, `Intervention ${number} pour vous`);
  await expect(mine).toBeVisible();
  await expect(posts.mecanicien.page.locator('main').getByText(number)).toBeVisible(); // Liste mise à jour sans recharger.
  await mine.getByRole('link').click();
  await posts.mecanicien.page.waitForURL(`**${url}`);
  await expect(posts.mecanicien.page.getByRole('heading', { level: 1 })).toBeVisible();

  for (const role of ['livreur', 'stock', 'commercial', 'comptable', 'garage'] as const) expect(await inbox(posts[role].page), role).not.toContain(number);
  expect(await inbox(admin.page)).toContain(number);
});

test('un droit retiré agit aussitôt sur l’écran resté ouvert', async () => {
  const { page } = posts.comptable;
  await page.goto('/admin/factures');
  await hydrated(page);
  await live(page);
  const devis = page.locator('a[href="/admin/devis"]');
  await expect(devis.first()).toBeAttached();

  const setQuotes = async (checked: boolean) => {
    await admin.page.goto('/admin/personnel/roles');
    await hydrated(admin.page);
    const role = admin.page.locator('details').filter({ hasText: 'Comptable' });
    await role.locator('summary').click();
    await role.locator('input[value="quotes.read"]').setChecked(checked, { force: true });
    await role.getByRole('button', { name: 'Enregistrer les droits' }).click();
    await expect(feedback(admin.page).first()).toBeVisible();
  };
  await setQuotes(false);
  await expect(devis).toHaveCount(0, { timeout: 40_000 });
  await setQuotes(true);
  await expect(devis.first()).toBeAttached({ timeout: 40_000 });
});
