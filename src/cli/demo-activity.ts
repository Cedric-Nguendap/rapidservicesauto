/**
 * Activité de DÉMONSTRATION : clients, commandes à tous les stades, achats fournisseurs, rendez-vous, devis,
 * interventions, avis, promotions, bannière, personnel. Tout est fictif et signalé « (démo) » ou « Exemple ».
 *
 * Passe exclusivement par les cas d'usage des modules (mêmes règles, stock, numérotation et audit que
 * l'application). Idempotent : chaque bloc vérifie d'abord s'il a déjà été créé.
 */
import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import { ensureBrand, getCategoryTree } from '@/modules/catalog';
import { productBrands, products, productVariants } from '@/modules/catalog/infra/schema';
import { listBanners, saveBanner } from '@/modules/content';
import { listCustomerVehicles, saveAddressForCustomer, saveCustomer, saveVehicleForCustomer } from '@/modules/customers';
import { customers } from '@/modules/customers/infra/schema';
import { moderateReview, submitReview } from '@/modules/engagement';
import { reviews } from '@/modules/engagement/infra/schema';
import { listZones } from '@/modules/fulfillment';
import { addDays, createStaffAppointment, isoWeekday, listPublicServices, listResources, localDay, localInstant } from '@/modules/garage';
import { ensureDefaultRoles, getUserPermissions, hashPassword, inviteStaff } from '@/modules/identity';
import { accounts, roles, users } from '@/modules/identity/infra/schema';
import { assignMechanic, changePhase, openIntervention } from '@/modules/interventions';
import { listCoupons, listPromotions, saveCoupon, savePromotion } from '@/modules/pricing';
import { createPurchaseOrder, getPurchaseOrder, receivePurchaseOrder, saveSupplier, sendPurchaseOrder } from '@/modules/purchasing';
import { suppliers } from '@/modules/purchasing/infra/schema';
import { createQuote, recordQuoteDecision, sendQuote } from '@/modules/quotes';
import {
  addToCart, assignDriver, cancelOrder, completeDelivery, completePickup, dispatchOrder, getOrderForCustomer, markReadyForPickup, placeBackofficeOrder,
  placeOrder, startPreparing, type CheckoutInput,
} from '@/modules/sales';
import { ensureMake, ensureModel } from '@/modules/vehicles';
import { getDb } from '@/platform/db/client';
import type { Logger } from '@/platform/logger';
import { toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';

/** Domaine réservé aux tests (RFC 2606) : aucun message ne peut partir vers une vraie personne. */
const MAIL = (who: string) => `${who}.demo@exemple.test`;

export async function seedActivity(actor: Actor, log: Logger) {
  await seedBrands();
  await seedPricing(actor);
  await seedBanner(actor);
  const staff = await seedStaff(actor);
  await enableDemoCheckout(actor);

  // Le reste ne se crée qu'une fois : la présence du premier client de démonstration fait foi.
  const [already] = await getDb().select({ id: customers.id }).from(customers).where(eq(customers.email, MAIL('aicha')));
  if (already) {
    log.info('Activité de démonstration déjà présente');
    return;
  }
  const sku = await variantsBySku();
  const people = await seedCustomers(actor);
  await seedPurchasing(actor, sku);
  await seedOrders(actor, staff, people, sku);
  await seedGarageActivity(actor, staff, people, sku);
  log.info('Activité de démonstration créée');
}

/* ---------- Catalogue : marques de pièces ---------- */

async function seedBrands() {
  const byPrefix: Record<string, string> = { 'DEMO-FR': 'Exemple Freinage', 'DEMO-FI': 'Exemple Filtration', 'DEMO-HU': 'Exemple Lubrifiants', 'DEMO-BA': 'Exemple Énergie', 'DEMO-SU': 'Exemple Suspension' };
  const db = getDb();
  for (const [prefix, name] of Object.entries(byPrefix)) {
    const brandId = await ensureBrand(db, name);
    const ids = db.select({ id: productVariants.productId }).from(productVariants).where(like(productVariants.sku, `${prefix}-%`));
    await db.update(products).set({ brandId }).where(and(inArray(products.id, ids), isNull(products.brandId)));
  }
  // Une marque déclarée mais sans produit, pour montrer l'état « Masquée ».
  const hidden = await ensureBrand(db, 'Exemple Archives');
  await db.update(productBrands).set({ isActive: false }).where(eq(productBrands.id, hidden));
}

/* ---------- Promotions, code promo, bannière ---------- */

async function seedPricing(actor: Actor) {
  if (!(await listPromotions(actor)).length) {
    const filtration = (await getCategoryTree()).find((c) => c.name === 'Filtration');
    await savePromotion(actor, {
      id: null, name: 'Démo · −10 % sur la filtration', type: 'percentage', value: 1_000, scope: filtration ? 'category' : 'all', targetIds: filtration ? [filtration.id] : [],
      startsAt: new Date(), endsAt: new Date(Date.now() + 60 * 86_400_000), isActive: true,
    });
  }
  if (!(await listCoupons(actor)).length) {
    await saveCoupon(actor, {
      id: null, code: 'DEMO10', label: 'Code de démonstration : −10 % dès 20 000 FCFA', type: 'percentage', value: 1_000, minOrderAmount: 20_000n, maxDiscountAmount: 15_000n,
      usageLimitTotal: 100, usageLimitPerCustomer: 1, startsAt: new Date(), endsAt: null, isActive: true,
    });
    await saveCoupon(actor, {
      id: null, code: 'DEMOLIVRAISON', label: 'Livraison offerte (démonstration)', type: 'free_shipping', value: 0, minOrderAmount: null, maxDiscountAmount: null,
      usageLimitTotal: null, usageLimitPerCustomer: null, startsAt: new Date(), endsAt: null, isActive: true,
    });
  }
}

async function seedBanner(actor: Actor) {
  if ((await listBanners(actor)).length) return;
  await saveBanner(actor, {
    id: null, title: 'Freinage : −15 % (démonstration)', text: 'Offre fictive pour illustrer les bannières de la boutique.', ctaLabel: 'Voir les pièces',
    href: '/boutique?promo=1', startsAt: null, endsAt: null, isActive: true, position: 0,
  });
}

/* ---------- Personnel : un compte par rôle ---------- */

interface DemoStaff { driver: Actor; mechanic: Actor }

async function seedStaff(actor: Actor): Promise<DemoStaff> {
  await ensureDefaultRoles();
  const password = process.env.SEED_DEMO_PASSWORD?.trim() || null;
  if (password && password.length < 12) throw new Error('SEED_DEMO_PASSWORD : 12 caractères au moins.');
  const member = async (code: string, name: string, email: string, jobTitle: string): Promise<Actor> => {
    let [user] = await getDb().select({ id: users.id }).from(users).where(eq(users.email, email));
    if (!user) {
      const [role] = await getDb().select().from(roles).where(eq(roles.code, code));
      user = { id: await inviteStaff(actor, { name, email, phone: null, jobTitle, roleIds: [role!.id] }) };
      // Compte actif d'emblée (affectable aux tournées et à l'atelier). Mot de passe : SEED_DEMO_PASSWORD,
      // sinon « Mot de passe oublié » (le message arrive dans Mailpit en développement).
      await getDb().update(users).set({ status: 'active' }).where(eq(users.id, user.id));
      if (password) await getDb().update(accounts).set({ password: await hashPassword(password) }).where(eq(accounts.userId, user.id));
    }
    return { type: 'user', userId: user.id, name, isStaff: true, permissions: (await getUserPermissions(user.id)).permissions };
  };
  await member('sales_manager', 'Commercial Démo', MAIL('commercial'), 'Responsable commercial (démo)');
  await member('stock_manager', 'Magasinier Démo', MAIL('stock'), 'Gestionnaire de stock (démo)');
  await member('garage_manager', 'Chef d’atelier Démo', MAIL('garage'), 'Responsable garage (démo)');
  await member('accountant', 'Comptable Démo', MAIL('comptable'), 'Comptable (démo)');
  return {
    driver: await member('driver', 'Livreur Démo', MAIL('livreur'), 'Livreur (démo)'),
    mechanic: await member('mechanic', 'Mécanicien Démo', MAIL('mecanicien'), 'Mécanicien (démo)'),
  };
}

/** Livraison et paiements hors ligne activés, seulement si l'entreprise ne les a pas encore réglés. */
async function enableDemoCheckout(actor: Actor) {
  const keys = ['fulfillment.delivery_enabled', 'payment.methods'] as const;
  const set = new Set((await getDb().select({ key: siteSettings.key }).from(siteSettings).where(inArray(siteSettings.key, [...keys]))).map((r) => r.key));
  const audit = toAuditActor(actor);
  if (!set.has('fulfillment.delivery_enabled')) await updateSetting('fulfillment.delivery_enabled', true, audit);
  if (!set.has('payment.methods')) await updateSetting('payment.methods', { mobileMoneyOnline: false, cashAtCounter: true, cashOnDelivery: true }, audit);
}

/* ---------- Clients ---------- */

interface Person { id: string; name: string; phone: string; vehicleId: string }

async function seedCustomers(actor: Actor): Promise<Person[]> {
  const zone = (await listZones({ activeOnly: true }))[0] ?? null;
  const makeId = await ensureMake(getDb(), 'Toyota');
  const hilux = await ensureModel(getDb(), makeId, 'Hilux');
  const corolla = await ensureModel(getDb(), makeId, 'Corolla');
  const list: [string, string, string, 'individual' | 'business', string | null, string, string, number][] = [
    ['aicha', 'Aïcha Mboumba (démo)', '+24177000101', 'individual', null, 'Louis', 'DEMO-101-A', 2018],
    ['jean', 'Jean-Paul Ndong (démo)', '+24177000102', 'individual', null, 'Glass', 'DEMO-102-B', 2016],
    ['transports', 'Transports Exemple SARL (démo)', '+24177000103', 'business', 'Transports Exemple SARL', 'Owendo', 'DEMO-103-C', 2020],
    ['mireille', 'Mireille Obiang (démo)', '+24177000104', 'individual', null, 'Nzeng-Ayong', 'DEMO-104-D', 2014],
    ['patrick', 'Patrick Moussavou (démo)', '+24177000105', 'individual', null, 'Akanda', 'DEMO-105-E', 2019],
  ];
  const people: Person[] = [];
  for (const [i, [key, name, phone, type, companyName, district, plate, year]] of list.entries()) {
    const id = await saveCustomer(actor, {
      id: null, type, name, companyName, taxId: null, tradeRegister: null, email: MAIL(key), phone, internalNotes: 'Client fictif créé par le jeu de démonstration.', source: i % 2 ? 'phone' : 'counter',
    });
    await saveAddressForCustomer(actor, id, null, {
      label: 'Domicile', recipientName: name, phone, city: 'Libreville', district, landmark: 'Repère fictif (démo)', street: null, additionalInfo: null, isDefault: true, deliveryZoneId: zone?.id ?? null,
    });
    await saveVehicleForCustomer(actor, id, null, {
      makeId, modelId: i % 2 ? corolla : hilux, engineId: null, makeText: null, modelText: null, year, fuel: i % 2 ? 'petrol' : 'diesel',
      registrationPlate: plate, vin: null, nickname: null, mileage: 60_000 + i * 15_000,
    });
    const vehicleId = (await listCustomerVehicles(id))[0]!.id;
    people.push({ id, name, phone, vehicleId });
  }
  return people;
}

/* ---------- Achats fournisseurs : reçu en partie, envoyé, brouillon ---------- */

type Skus = Map<string, { variantId: string; productId: string }>;

async function variantsBySku(): Promise<Skus> {
  const rows = await getDb().select({ sku: productVariants.sku, variantId: productVariants.id, productId: productVariants.productId }).from(productVariants)
    .where(and(like(productVariants.sku, 'DEMO-%'), isNull(productVariants.archivedAt)));
  return new Map(rows.map((r) => [r.sku, { variantId: r.variantId, productId: r.productId }]));
}

async function seedPurchasing(actor: Actor, sku: Skus) {
  const supplier = async (code: string, name: string, leadTimeDays: number) => {
    const [known] = await getDb().select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.code, code));
    return known?.id ?? saveSupplier(actor, {
      id: null, code, name, contactName: 'Contact fictif', phone: '+24177000190', email: MAIL(code.toLowerCase()), address: 'Zone industrielle fictive, Libreville',
      taxId: null, paymentTerms: '30 jours fin de mois', leadTimeDays, notes: 'Fournisseur de démonstration.', isActive: true,
    });
  };
  const parts = await supplier('DEMO-PIECES', 'Exemple Pièces Distribution (démo)', 7);
  const oils = await supplier('DEMO-LUBS', 'Exemple Lubrifiants Import (démo)', 14);
  const line = (code: string, quantity: number, unitCost: bigint) => ({ variantId: sku.get(code)!.variantId, quantity, unitCost });

  // 1. Bon reçu en partie : le stock des filtres et plaquettes augmente, le reliquat reste attendu.
  const received = await createPurchaseOrder(actor, parts, [line('DEMO-FI-0044', 20, 3_200n), line('DEMO-FR-0418', 10, 9_800n)]);
  await sendPurchaseOrder(actor, received.id);
  const po = await getPurchaseOrder(actor, received.id);
  const quantities = new Map(po!.lines.map((l) => [l.id, l.variantId === sku.get('DEMO-FI-0044')!.variantId ? 20 : 4]));
  await receivePurchaseOrder(actor, received.id, { quantities, notes: 'Réception de démonstration : 6 plaquettes en reliquat.' });
  // 2. Bon envoyé, en attente de livraison.
  const sent = await createPurchaseOrder(actor, oils, [line('DEMO-HU-0105', 24, 13_500n)]);
  await sendPurchaseOrder(actor, sent.id);
  // 3. Brouillon à compléter.
  await createPurchaseOrder(actor, parts, [line('DEMO-BA-0080', 2, 52_000n)]);
}

/* ---------- Commandes à tous les stades ---------- */

async function seedOrders(actor: Actor, staff: DemoStaff, people: Person[], sku: Skus) {
  const v = (code: string) => sku.get(code)!.variantId;
  const [aicha, jean, transports, mireille, patrick] = people as [Person, Person, Person, Person, Person];

  // Vente au comptoir remise et encaissée : commande terminée (ouvre le droit à un avis).
  await placeBackofficeOrder(actor, {
    customerId: aicha.id, contactName: null, contactPhone: null, contactEmail: null, lines: [{ variantId: v('DEMO-FR-0418'), quantity: 1 }, { variantId: v('DEMO-FI-0044'), quantity: 2 }],
    paymentMethod: 'cash_counter', collect: 'cash_counter', handOver: true, note: 'Vente comptoir (démo)',
  });
  await placeBackofficeOrder(actor, {
    customerId: transports.id, contactName: null, contactPhone: null, contactEmail: null, lines: [{ variantId: v('DEMO-PN-2656'), quantity: 4 }],
    paymentMethod: 'cash_counter', collect: 'bank_transfer', handOver: true, note: 'Flotte de véhicules (démo)',
  });

  // Commande en ligne à retirer : prête au retrait, puis une autre retirée.
  const pickup = (person: Person): CheckoutInput => ({
    contactName: person.name, contactPhone: person.phone, contactEmail: null, fulfillmentMethod: 'pickup', zoneId: null, address: null,
    saveAddress: false, paymentMethod: 'cash_counter', customerNote: 'Commande de démonstration',
  });
  const order = async (person: Person, lines: [string, number][], input: CheckoutInput) => {
    const owner = { customerId: person.id, token: null };
    for (const [code, qty] of lines) await addToCart(owner, v(code), qty);
    return placeOrder(owner, input, { userId: null });
  };
  const ready = await order(jean, [['DEMO-AC-0004', 1]], pickup(jean));
  await startPreparing(actor, ready.id);
  await markReadyForPickup(actor, ready.id);

  const collected = await order(mireille, [['DEMO-CL-0134', 1]], pickup(mireille));
  await startPreparing(actor, collected.id);
  await markReadyForPickup(actor, collected.id);
  const code = (await getOrderForCustomer(collected.number, { customerId: mireille.id, token: null }))!.pickupCode!;
  await completePickup(actor, collected.id, { code, collect: 'cash_counter' });

  // Nouvelle commande à traiter (alerte du back-office).
  await order(patrick, [['DEMO-FI-0201', 1], ['DEMO-HU-0105', 1]], pickup(patrick));

  // Livraisons : une en cours chez le livreur, une livrée et encaissée.
  const zone = (await listZones({ activeOnly: true }))[0];
  if (zone) {
    const delivery = (person: Person, district: string): CheckoutInput => ({
      ...pickup(person), fulfillmentMethod: 'delivery', zoneId: zone.id, paymentMethod: 'cash_on_delivery',
      address: { recipientName: person.name, phone: person.phone, city: 'Libreville', district, landmark: 'Repère fictif (démo)', street: null, additionalInfo: null },
    });
    const onTheWay = await order(transports, [['DEMO-BA-0080', 1]], delivery(transports, 'Owendo'));
    await startPreparing(actor, onTheWay.id);
    await assignDriver(actor, onTheWay.id, staff.driver.userId);
    await dispatchOrder(staff.driver, onTheWay.id);

    const delivered = await order(aicha, [['DEMO-FR-0412', 2]], delivery(aicha, 'Louis'));
    await startPreparing(actor, delivered.id);
    await assignDriver(actor, delivered.id, staff.driver.userId);
    await dispatchOrder(staff.driver, delivered.id);
    const handover = (await getOrderForCustomer(delivered.number, { customerId: aicha.id, token: null }))!.handoverCode!;
    await completeDelivery(staff.driver, delivered.id, { code: handover, collected: true });
  }

  // Commande annulée (motif tracé, stock libéré).
  const cancelled = await order(jean, [['DEMO-SU-0310', 2]], pickup(jean));
  await cancelOrder(actor, cancelled.id, 'Client injoignable (démonstration)');

  // Avis : un publié, un en attente de modération.
  await submitReview(aicha.id, sku.get('DEMO-FR-0418')!.productId, { rating: 5, title: 'Bon freinage (démo)', body: 'Avis fictif : montage facile, freinage silencieux depuis.' });
  const [published] = await getDb().select({ id: reviews.id }).from(reviews).where(eq(reviews.customerId, aicha.id));
  await moderateReview(actor, published!.id, 'approved', null);
  await submitReview(transports.id, sku.get('DEMO-PN-2656')!.productId, { rating: 4, title: null, body: 'Avis fictif en attente de modération : bonne tenue de route.' });
}

/* ---------- Atelier : rendez-vous, devis, interventions ---------- */

async function seedGarageActivity(actor: Actor, staff: DemoStaff, people: Person[], sku: Skus) {
  const services = await listPublicServices();
  const service = (name: string) => services.find((s) => s.name === name)?.id;
  const lift = (await listResources(actor)).find((r) => r.type === 'lift' && r.isActive)?.id ?? null;
  const [aicha, jean, transports, mireille, patrick] = people as [Person, Person, Person, Person, Person];

  // Deux rendez-vous sur les prochains jours ouvrés, à 9 h (heure de Libreville).
  let day = addDays(localDay(new Date()), 1);
  const nextWorkday = () => {
    while (isoWeekday(day) > 5) day = addDays(day, 1);
    const current = day;
    day = addDays(day, 1);
    return current;
  };
  const book = async (person: Person, name: string, problem: string) => {
    const id = service(name);
    if (!id) return;
    await createStaffAppointment(actor, {
      customerId: person.id, contactName: person.name, contactPhone: person.phone, contactEmail: null, vehicleText: null, serviceIds: [id],
      startsAt: localInstant(nextWorkday(), '09:00'), resourceId: lift, problemDescription: problem, internalNotes: 'Rendez-vous de démonstration', source: 'phone',
    });
  };
  await book(jean, 'Vidange moteur', 'Vidange des 70 000 km (démo).');
  await book(patrick, 'Freinage', 'Bruit au freinage à l’avant (démo).');

  // Devis envoyé, en attente de réponse.
  const validUntil = addDays(localDay(new Date()), 15);
  const labor = (description: string, quantity: string, unitPrice: bigint) => ({ lineType: 'labor' as const, description, quantity, unitPrice, serviceId: null, variantId: null });
  const part = (code: string, description: string, quantity: string, unitPrice: bigint) => ({ lineType: 'part' as const, description, quantity, unitPrice, serviceId: null, variantId: sku.get(code)!.variantId });
  const pending = await createQuote(actor, {
    customerId: mireille.id, contactName: null, contactPhone: null, contactEmail: null, customerVehicleId: mireille.vehicleId, vehicleText: null,
    kind: 'workshop', requestId: null, appointmentId: null, validUntil,
    lines: [labor('Remplacement amortisseurs avant', '2', 15_000n), part('DEMO-SU-0310', 'Amortisseur avant', '2', 64_000n)],
  });
  await sendQuote(actor, pending.id);

  // Devis accepté par téléphone puis transformé en intervention, en cours de réparation.
  const accepted = await createQuote(actor, {
    customerId: transports.id, contactName: null, contactPhone: null, contactEmail: null, customerVehicleId: transports.vehicleId, vehicleText: null,
    kind: 'workshop', requestId: null, appointmentId: null, validUntil,
    lines: [labor('Remplacement disques et plaquettes avant', '1.5', 15_000n), part('DEMO-FR-0412', 'Disque de frein avant', '2', 45_000n), part('DEMO-FR-0418', 'Plaquettes de frein avant', '1', 18_500n)],
  });
  await sendQuote(actor, accepted.id);
  await recordQuoteDecision(actor, accepted.id, 'accepted', 'phone', 'Accord donné par téléphone (démo).');
  const repair = await openIntervention(actor, {
    customerId: transports.id, contactName: null, contactPhone: null, contactEmail: null, customerVehicleId: transports.vehicleId, vehicleText: null,
    appointmentId: null, quoteId: accepted.id, reportedProblem: 'Vibrations au freinage (démo).', mileageIn: 95_000, estimatedCompletionAt: new Date(Date.now() + 2 * 86_400_000),
  });
  await assignMechanic(actor, repair.id, staff.mechanic.userId!, 'lead');
  await changePhase(actor, repair.id, 'in_progress', 'Pièces disponibles, travaux commencés (démo).');

  // Véhicule déposé sans devis : en diagnostic.
  const diagnosis = await openIntervention(actor, {
    customerId: aicha.id, contactName: null, contactPhone: null, contactEmail: null, customerVehicleId: aicha.vehicleId, vehicleText: null,
    appointmentId: null, quoteId: null, reportedProblem: 'Voyant moteur allumé (démo).', mileageIn: 61_000, estimatedCompletionAt: null,
  });
  await assignMechanic(actor, diagnosis.id, staff.mechanic.userId!, 'lead');
  await changePhase(actor, diagnosis.id, 'diagnosis', null);
}
