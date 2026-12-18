/**
 * Données de DÉMONSTRATION, clairement fictives (marques « Exemple », SKU « DEMO- », noms « (démo) »).
 * Référentiel (catalogue, véhicules, contenus, zones, atelier) puis activité (demo-activity.ts) : clients,
 * commandes, achats, rendez-vous, devis, interventions, avis, promotions, personnel.
 * Idempotent : relancer ne crée pas de doublon.
 * Usage : pnpm seed:demo [--referentiel]
 * Dans l'image Docker : node dist/seed-demo.js [--referentiel] [--force]
 *   --referentiel  référentiel seul : ni clients, ni commandes, ni achats, ni devis, ni personnel fictifs.
 *   --force        obligatoire en production (APP_ENV=production) : confirme l'ajout de données fictives.
 */
import { eq } from 'drizzle-orm';
import { saveCategory, getCategoryTree, saveProduct, type ProductInput } from '@/modules/catalog';
import { listFaq, saveContent, saveFaq } from '@/modules/content';
import { listZones, saveRateRule, saveZone } from '@/modules/fulfillment';
import { getOpeningHours, listPublicServices, saveOpeningHours, saveResource, saveService, type ServiceInput } from '@/modules/garage';
import { contentPages } from '@/modules/content/infra/schema';
import { productVariants } from '@/modules/catalog/infra/schema';
import { ensureDefaultRoles } from '@/modules/identity';
import { adjustStock } from '@/modules/inventory';
import { ensureMake, ensureModel, saveEngine } from '@/modules/vehicles';
import { getEnv } from '@/platform/config/env';
import { closeDb, getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { createLogger } from '@/platform/logger';
import { systemActor } from '@/platform/rbac';
import { stopProducer } from '@/platform/jobs';
import { seedActivity } from './demo-activity';

const log = createLogger({ service: 'seed' });
const actor = systemActor('seed-demo');

const CATEGORIES: [string, string, string[]][] = [
  ['Freinage', 'disc', ['Disques', 'Plaquettes', 'Tambours']],
  ['Filtration', 'filter', ['Filtres à huile', 'Filtres à air', 'Filtres à carburant']],
  ['Huiles et lubrifiants', 'oil', []],
  ['Batterie et électricité', 'battery', []],
  ['Suspension et direction', 'shock', []],
  ['Pneumatiques', 'tire', []],
  ['Climatisation', 'snow', []],
  ['Accessoires', 'wheel', []],
];

/** Référentiel de véhicules courants au Gabon (années indicatives, à faire valider par le garage). */
const VEHICLES: [string, string, [string, number, number | null, 'diesel' | 'petrol'][]][] = [
  ['Toyota', 'Hilux', [['2.4 D-4D', 2016, null, 'diesel'], ['2.8 D-4D', 2016, null, 'diesel']]],
  ['Toyota', 'Corolla', [['1.6 VVT-i', 2013, 2019, 'petrol'], ['1.8 Hybride', 2019, null, 'petrol']]],
  ['Toyota', 'Land Cruiser', [['4.5 V8 D-4D', 2008, 2021, 'diesel']]],
  ['Hyundai', 'Tucson', [['2.0 CRDi', 2015, 2020, 'diesel']]],
  ['Nissan', 'Navara', [['2.3 dCi', 2015, null, 'diesel']]],
  ['Mitsubishi', 'L200', [['2.4 DI-D', 2015, null, 'diesel']]],
  ['Suzuki', 'Swift', [['1.2 Dualjet', 2017, null, 'petrol']]],
];

const PRODUCTS: { name: string; cat: string; sku: string; price: number; sale?: number; stock: number; threshold: number; oem?: string; universal?: boolean; axle?: 'front' | 'rear'; availability?: 'on_order'; specs?: [string, string][] }[] = [
  { name: 'Disque de frein avant ventilé 296 mm', cat: 'Disques', sku: 'DEMO-FR-0412', price: 45_000, sale: 38_250, stock: 6, threshold: 4, oem: '43512-0K060', axle: 'front', specs: [['Diamètre', '296 mm'], ['Épaisseur', '28 mm']] },
  { name: 'Plaquettes de frein avant', cat: 'Plaquettes', sku: 'DEMO-FR-0418', price: 18_500, stock: 12, threshold: 5, oem: '04465-0K290', axle: 'front' },
  { name: 'Kit tambours arrière', cat: 'Tambours', sku: 'DEMO-FR-0733', price: 52_000, stock: 0, threshold: 3, axle: 'rear' },
  { name: 'Filtre à huile', cat: 'Filtres à huile', sku: 'DEMO-FI-0044', price: 6_500, stock: 1, threshold: 8, oem: '90915-YZZD4' },
  { name: 'Filtre à gazole avec décanteur', cat: 'Filtres à carburant', sku: 'DEMO-FI-0120', price: 9_500, stock: 0, threshold: 2, availability: 'on_order' },
  { name: 'Filtre à air moteur', cat: 'Filtres à air', sku: 'DEMO-FI-0201', price: 11_000, stock: 9, threshold: 4 },
  { name: 'Huile moteur diesel 10W-40 – 5 L', cat: 'Huiles et lubrifiants', sku: 'DEMO-HU-0105', price: 22_000, stock: 2, threshold: 10, universal: true, specs: [['Viscosité', '10W-40'], ['Contenance', '5 L']] },
  { name: 'Batterie 12 V 80 Ah – 680 A', cat: 'Batterie et électricité', sku: 'DEMO-BA-0080', price: 78_000, stock: 4, threshold: 2, universal: true },
  { name: 'Amortisseur avant', cat: 'Suspension et direction', sku: 'DEMO-SU-0310', price: 64_000, stock: 3, threshold: 2, axle: 'front' },
  { name: 'Pneu 265/65 R17 tout-terrain', cat: 'Pneumatiques', sku: 'DEMO-PN-2656', price: 95_000, stock: 8, threshold: 4 },
  { name: 'Recharge de gaz de climatisation R134a', cat: 'Climatisation', sku: 'DEMO-CL-0134', price: 15_000, stock: 10, threshold: 3, universal: true },
  { name: 'Tapis de sol caoutchouc (jeu de 4)', cat: 'Accessoires', sku: 'DEMO-AC-0004', price: 19_000, stock: 5, threshold: 2, universal: true },
];

const args = new Set(process.argv.slice(2));
const referenceOnly = args.has('--referentiel');

async function main() {
  if (getEnv().APP_ENV === 'production' && !args.has('--force')) {
    throw new Error('En production, ajoutez --force pour confirmer l’ajout de données fictives (et --referentiel pour ne charger que le référentiel)');
  }
  await ensureDefaultRoles();

  const existing = new Set((await getCategoryTree({ includeInactive: true })).flatMap((c) => [c.name, ...c.children.map((x) => x.name)]));
  for (const [position, [name, icon, children]] of CATEGORIES.entries()) {
    if (!existing.has(name)) await saveCategory(actor, { id: null, parentId: null, name, icon, description: null, position, isActive: true });
    const parent = (await getCategoryTree({ includeInactive: true })).find((c) => c.name === name)!;
    for (const child of children) {
      if (!existing.has(child)) await saveCategory(actor, { id: null, parentId: parent.id, name: child, icon, description: null, position: 0, isActive: true });
    }
  }
  const flat = (await getCategoryTree()).flatMap((c) => [c, ...c.children]);

  const engines: { makeId: string; modelId: string }[] = [];
  for (const [make, model, variants] of VEHICLES) {
    const makeId = await ensureMake(getDb(), make);
    const modelId = await ensureModel(getDb(), makeId, model);
    for (const [label, yearFrom, yearTo, fuel] of variants) {
      await saveEngine(actor, { id: null, modelId, label, yearFrom, yearTo, fuel, displacementCc: null, engineCode: null, isActive: true });
    }
    engines.push({ makeId, modelId });
  }
  const hilux = engines[0]!;

  for (const [i, p] of PRODUCTS.entries()) {
    const [known] = await getDb().select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.sku, p.sku));
    if (known) continue;
    const input: ProductInput = {
      id: null, name: p.name, shortDescription: 'Article de démonstration (données fictives).', description: 'Fiche de **démonstration** : texte, prix et stock fictifs, à remplacer par le catalogue réel.',
      categoryId: flat.find((c) => c.name === p.cat)!.id, brandId: null, condition: 'new', axle: p.axle ?? null, isUniversal: !!p.universal, warranty: null,
      specs: (p.specs ?? []).map(([label, value]) => ({ label, value })), status: 'published', isFeatured: i < 8, newUntil: i === 4 ? new Date(Date.now() + 30 * 86_400_000) : null,
      oemNumbers: p.oem ? [p.oem] : [], relations: [],
      compatibilities: p.universal ? [] : [{ ...hilux, engineId: null, yearFrom: 2016, yearTo: null, notes: null, verified: i % 4 !== 3 }],
      variants: [{ id: null, sku: p.sku, barcode: null, label: null, price: BigInt(p.price), salePrice: p.sale ? BigInt(p.sale) : null, saleStartsAt: null, saleEndsAt: null, availability: p.availability ?? 'stock', leadTimeDays: p.availability ? 7 : null, lowStockThreshold: p.threshold, weightG: null }],
    };
    await saveProduct(actor, input);
    const [variant] = await getDb().select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.sku, p.sku));
    if (p.stock) await adjustStock(actor, { variantId: variant!.id, quantity: p.stock, type: 'initial', reason: 'Démonstration', unitCost: null, requestId: uuidv7() });
  }
  await seedContent();
  await seedDeliveryZones();
  await seedGarage();
  if (referenceOnly) {
    log.info('Référentiel de démonstration prêt (activité fictive non chargée)');
    return;
  }
  await seedActivity(actor, log);
  log.info('Données de démonstration prêtes');
}

/** Zones de livraison de démonstration : noms et tarifs fictifs, à remplacer par ceux de l'entreprise. */
async function seedDeliveryZones() {
  if ((await listZones()).length) return;
  const zones: [string, string, bigint, bigint | null][] = [
    ['Zone démo A (fictive)', 'Quartiers fictifs : Centre, Port', 2_000n, 100_000n],
    ['Zone démo B (fictive)', 'Quartiers fictifs : Périphérie nord', 3_500n, null],
  ];
  for (const [position, [name, areas, fee, freeAboveAmount]] of zones.entries()) {
    const zoneId = await saveZone(actor, { id: null, name, description: 'Données fictives', areas, isActive: true, position });
    await saveRateRule(actor, { id: null, zoneId, ruleType: 'flat', minWeightG: null, maxWeightG: null, minAmount: null, maxAmount: null, fee, freeAboveAmount, priority: 0, isActive: true });
  }
}

/**
 * Atelier de démonstration : prestations sans prix (sur devis) ou à prix fictif signalé, horaires et postes fictifs.
 * Les vrais tarifs, durées et horaires sont saisis par le garage.
 */
async function seedGarage() {
  if ((await listPublicServices()).length) return;
  const services: Omit<ServiceInput, 'id' | 'slug' | 'isActive' | 'description' | 'conditions'>[] = [
    { name: 'Vidange moteur', shortDescription: 'Huile moteur et filtre à huile, contrôle des niveaux (démonstration).', pricingType: 'on_quote', price: null, durationMinutes: 60, bookableOnline: true, requiredResourceType: 'lift', position: 0 },
    { name: 'Freinage', shortDescription: 'Contrôle et remplacement des plaquettes et disques (démonstration).', pricingType: 'on_quote', price: null, durationMinutes: 120, bookableOnline: true, requiredResourceType: 'lift', position: 1 },
    { name: 'Diagnostic électronique', shortDescription: 'Lecture des codes défaut et recherche de panne (démonstration).', pricingType: 'on_quote', price: null, durationMinutes: 60, bookableOnline: true, requiredResourceType: 'diagnostic_station', position: 2 },
    { name: 'Pneus : vente et montage', shortDescription: 'Montage, équilibrage, réparation de crevaison (démonstration).', pricingType: 'on_quote', price: null, durationMinutes: 60, bookableOnline: true, requiredResourceType: 'lift', position: 3 },
    { name: 'Parallélisme', shortDescription: 'Réglage de la géométrie des trains roulants (démonstration).', pricingType: 'on_quote', price: null, durationMinutes: 60, bookableOnline: true, requiredResourceType: 'alignment_bench', position: 4 },
    { name: 'Climatisation', shortDescription: 'Recharge et contrôle d’étanchéité (démonstration).', pricingType: 'on_quote', price: null, durationMinutes: null, bookableOnline: false, requiredResourceType: null, position: 5 },
  ];
  for (const s of services) await saveService(actor, { ...s, id: null, slug: null, isActive: true, description: null, conditions: 'Données de démonstration : tarif et durée à définir par le garage.' });
  if (!(await getOpeningHours()).length) {
    const weekdays = [1, 2, 3, 4, 5].flatMap((weekday) => [{ weekday, opensAt: '08:00', closesAt: '12:00' }, { weekday, opensAt: '14:00', closesAt: '18:00' }]);
    await saveOpeningHours(actor, [...weekdays, { weekday: 6, opensAt: '08:00', closesAt: '13:00' }]);
  }
  for (const [position, [name, type]] of ([['Pont 1 (démo)', 'lift'], ['Pont 2 (démo)', 'lift'], ['Banc de diagnostic (démo)', 'diagnostic_station'], ['Banc de parallélisme (démo)', 'alignment_bench']] as const).entries()) {
    await saveResource(actor, { id: null, name, type, isActive: true, position });
  }
}

/** Contenus de démonstration, signalés comme fictifs. Les textes légaux réels (CGV…) sont fournis par l'entreprise. */
async function seedContent() {
  const DEMO = '\n\n_Texte de démonstration (données fictives)._';
  const articles: [string, string, string, string][] = [
    ['Quand faut-il changer ses plaquettes de frein ?', 'Freinage', 'Les signes qui ne trompent pas : bruit métallique, pédale plus longue, témoin d’usure.',
      '## Les signes d’usure\n- Un sifflement ou un bruit métallique au freinage\n- Une distance de freinage plus longue\n- Le témoin d’usure allumé au tableau de bord\n\n## Notre conseil\nFaites contrôler l’épaisseur des plaquettes à chaque vidange.'],
    ['Choisir la bonne huile moteur pour un climat chaud', 'Entretien', 'Viscosité, norme constructeur, fréquence de vidange : l’essentiel pour bien choisir.',
      '## Lire la viscosité\nLe second chiffre (par ex. 40 dans 10W-40) indique la tenue à chaud.\n\n## Respecter la norme\nLe carnet d’entretien du véhicule indique la norme à respecter.'],
  ];
  for (const [title, topic, excerpt, body] of articles) {
    const [known] = await getDb().select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.title, title));
    if (!known) await saveContent(actor, { id: null, kind: 'article', title, slug: null, excerpt, body: body + DEMO, topic, seoDescription: excerpt, showInFooter: false, status: 'published' });
  }
  const [page] = await getDb().select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.slug, 'livraison-et-retours'));
  if (!page) {
    await saveContent(actor, {
      id: null, kind: 'page', title: 'Livraison et retours', slug: 'livraison-et-retours', excerpt: 'Retrait au garage, livraison et retours.',
      body: '## Retrait au garage\nVotre code de retrait vous est envoyé par SMS dès que la commande est prête.\n\n## Livraison\nLes frais dépendent de votre zone et sont indiqués avant le paiement.' + DEMO,
      topic: null, seoDescription: null, showInFooter: true, status: 'published',
    });
  }
  if (!(await listFaq({ includeHidden: true })).length) {
    const faq: [string, string, string][] = [
      ['Commande', 'Comment savoir si une pièce est compatible avec mon véhicule ?', 'Indiquez votre véhicule : chaque fiche affiche « Compatible · vérifié » ou « Compatibilité à confirmer ». En cas de doute, demandez-nous confirmation.'],
      ['Paiement', 'Quels moyens de paiement acceptez-vous ?', 'Les moyens de paiement disponibles sont indiqués à la commande : Mobile Money, paiement à la caisse ou à la livraison selon les cas.'],
      ['Livraison', 'Puis-je retirer ma commande au garage ?', 'Oui : un code de retrait vous est envoyé par SMS quand la commande est prête.'],
      ['Garage', 'Pouvez-vous poser une pièce achetée en ligne ?', 'Oui, prenez rendez-vous pour la pose : le garage vous confirme le créneau et le devis.'],
    ];
    for (const [position, [topic, question, answer]] of faq.entries()) {
      await saveFaq(actor, { id: null, topic, question, answer: `${answer} (Données fictives.)`, position, isPublished: true });
    }
  }
}

main()
  .catch((error: unknown) => {
    log.error('Échec du chargement des données de démonstration', { error });
    process.exitCode = 1;
  })
  .finally(async () => {
    await stopProducer();
    await closeDb();
  });
