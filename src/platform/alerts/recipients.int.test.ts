import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { listAppointments, getAppointment } from '@/modules/garage';
import { appointments } from '@/modules/garage/infra/schema';
import { createWebCustomer } from '@/modules/customers';
import { ensureDefaultRoles, getUserPermissions, inviteStaff } from '@/modules/identity';
import { roles, userRoles, users } from '@/modules/identity/infra/schema';
import { assignMechanic, changePhase, openIntervention, unassignMechanic } from '@/modules/interventions';
import { interventions } from '@/modules/interventions/infra/schema';
import { adjustStock } from '@/modules/inventory';
import { getNavCounters } from '@/modules/reporting';
import { submitRequest, updateRequest } from '@/modules/requests';
import { customerRequests } from '@/modules/requests/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, type Actor } from '@/platform/rbac';
import { canSeeAlert, countUnreadAlerts, listAlerts, markAlertsRead, raiseAlert } from './index';
import { staffAlerts } from './schema';

/** Une équipe complète connectée en même temps : chacun ne reçoit que ce qui le concerne, les administrateurs reçoivent tout. */
const root = systemActor('test');
const tag = uuidv7().slice(-6);
const ROLES = {
  owner: 'super_admin', admin: 'admin', seller: 'sales_manager', stock: 'stock_manager', garage: 'garage_manager',
  mechanic: 'mechanic', otherMechanic: 'mechanic', accountant: 'accountant', driver: 'driver', otherDriver: 'driver',
} as const;
type Member = keyof typeof ROLES;
const team = {} as Record<Member, Actor>;

async function member(key: Member): Promise<Actor> {
  const [role] = await getDb().select().from(roles).where(eq(roles.code, ROLES[key]));
  const userId = await inviteStaff(root, { name: key, email: `${key.toLowerCase()}-${tag}@exemple.test`, phone: null, jobTitle: null, roleIds: [role!.id] });
  await getDb().update(users).set({ status: 'active' }).where(eq(users.id, userId));
  return { type: 'user', userId, name: key, isStaff: true, permissions: (await getUserPermissions(userId)).permissions };
}

/** Membres qui voient une alerte dont le titre contient `text` ; la règle en base et celle du flux direct doivent concorder. */
async function recipients(text: string): Promise<Member[]> {
  const rows = (await getDb().select().from(staffAlerts)).filter((a) => a.title.includes(text));
  expect(rows, `alerte « ${text} »`).toHaveLength(1);
  const seen: Member[] = [];
  for (const key of Object.keys(ROLES) as Member[]) {
    const listed = (await listAlerts(team[key], { limit: 500 })).some((a) => a.id === rows[0]!.id);
    expect(canSeeAlert(team[key], rows[0]!), key).toBe(listed);
    if (listed) seen.push(key);
  }
  return seen;
}

const openSheet = (contactName: string, appointmentId: string | null = null) => openIntervention(team.garage, {
  customerId: null, contactName, contactPhone: '+24177889900', contactEmail: null, customerVehicleId: null, vehicleText: 'Toyota Hilux',
  appointmentId, quoteId: null, reportedProblem: 'Bruit', mileageIn: null, estimatedCompletionAt: null,
});

beforeAll(async () => {
  await ensureDefaultRoles();
  for (const key of Object.keys(ROLES) as Member[]) team[key] = await member(key);
});

// Base partagée : les autres tests partent d'un planning vide et sans super administrateur.
afterAll(async () => {
  await getDb().delete(userRoles).where(eq(userRoles.userId, team.owner.userId!));
  for (const { id } of await getDb().select({ id: appointments.id }).from(appointments).where(like(appointments.number, `%-${tag}`))) {
    await getDb().update(interventions).set({ appointmentId: null }).where(eq(interventions.appointmentId, id));
    await getDb().delete(appointments).where(eq(appointments.id, id));
  }
});

describe('destinataires des alertes', () => {
  it('par métier : vente, paiement, retour, devis, rendez-vous', async () => {
    const raise = (title: string, permission: Parameters<typeof raiseAlert>[1]['permission']) =>
      getDb().transaction((tx) => raiseAlert(tx, { kind: 'order', title: `${title} ${tag}`, url: '/admin', permission }));
    await Promise.all([raise('Commande', 'orders.manage'), raise('Paiement', 'payments.read'), raise('Devis', 'quotes.manage'), raise('Rendez-vous', 'garage.manage')]);
    expect(await recipients(`Commande ${tag}`)).toEqual(['owner', 'admin', 'seller']);
    expect(await recipients(`Paiement ${tag}`)).toEqual(['owner', 'admin', 'seller', 'accountant']);
    expect(await recipients(`Devis ${tag}`)).toEqual(['owner', 'admin', 'garage']);
    expect(await recipients(`Rendez-vous ${tag}`)).toEqual(['owner', 'admin', 'garage']);
  });

  it('demandes clients : les pièces aux ventes, l’atelier au garage, puis la personne qui la suit', async () => {
    const request = (type: 'part_search' | 'workshop_quote' | 'contact') => submitRequest({
      type, name: 'Client', phone: '+24177000111', email: null, customerId: null, subject: null, message: 'Bonjour', vehicle: null, reference: null, productId: null,
    });
    const [part, workshop, contact] = [await request('part_search'), await request('workshop_quote'), await request('contact')];
    expect(await recipients(part)).toEqual(['owner', 'admin', 'seller']);
    expect(await recipients(workshop)).toEqual(['owner', 'admin', 'garage']);
    expect(await recipients(contact)).toEqual(['owner', 'admin', 'seller', 'garage']);

    const [row] = await getDb().select().from(customerRequests).where(eq(customerRequests.number, contact));
    const assign = () => updateRequest(team.admin, row!.id, { status: 'in_progress', assignedTo: team.garage.userId });
    await assign();
    await assign(); // Même personne : pas de seconde alerte.
    expect(await recipients(`${contact} à suivre`)).toEqual(['owner', 'admin', 'garage']);
  });

  it('atelier : seul le mécanicien affecté est prévenu, et le responsable quand les travaux sont finis', async () => {
    const { id, number } = await openSheet('Client atelier');
    await assignMechanic(team.garage, id, team.mechanic.userId!, 'lead');
    expect(await recipients(`${number} pour vous`)).toEqual(['owner', 'admin', 'mechanic']);

    await changePhase(team.garage, id, 'diagnosis', null);
    expect(await recipients(`${number} · Diagnostic`)).toEqual(['owner', 'admin', 'mechanic']);
    await changePhase(team.mechanic, id, 'in_progress', null);
    await changePhase(team.mechanic, id, 'done', null);
    const done = (await getDb().select().from(staffAlerts)).filter((a) => a.title.startsWith(number)).at(-1)!;
    expect(canSeeAlert(team.garage, done)).toBe(true);
    expect(canSeeAlert(team.mechanic, done)).toBe(false); // Il est l'auteur : rien à lui apprendre.
    expect(canSeeAlert(team.otherMechanic, done)).toBe(false);

    const other = await openSheet('Client retiré');
    await assignMechanic(team.garage, other.id, team.otherMechanic.userId!, 'lead');
    await unassignMechanic(team.garage, other.id, team.otherMechanic.userId!);
    expect(await recipients(`${other.number} retirée`)).toEqual(['owner', 'admin', 'otherMechanic']);
  });

  it('stock : le gestionnaire est prévenu au passage du seuil, une seule fois', async () => {
    await saveCategory(root, { id: null, parentId: null, name: `Seuil ${tag}`, icon: null, description: null, position: 0, isActive: true });
    const categoryId = (await getCategoryTree()).find((c) => c.name === `Seuil ${tag}`)!.id;
    const productId = await saveProduct(root, {
      id: null, name: `Bougie ${tag}`, shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
      status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
      variants: [{ id: null, sku: `BOUGIE-${tag}`, barcode: null, label: null, price: 5_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: 3, weightG: null }],
    });
    const variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
    const move = (quantity: number) => adjustStock(root, { variantId, quantity, type: 'adjustment', reason: 'test', unitCost: null, requestId: uuidv7() });
    await move(10);
    await move(-5);
    expect((await getDb().select().from(staffAlerts)).filter((a) => a.title.includes(`Bougie ${tag}`))).toHaveLength(0);
    await move(-2);
    await move(-1); // Déjà sous le seuil.
    expect(await recipients(`Stock bas · Bougie ${tag}`)).toEqual(['owner', 'admin', 'stock']);
  });
});

describe('plusieurs personnes à la fois', () => {
  it('affectations simultanées : chaque mécanicien ne reçoit que les siennes', async () => {
    const sheets = await Promise.all(Array.from({ length: 6 }, (_, n) => openSheet(`Client simultané ${n}`)));
    const mechanics = [team.mechanic, team.otherMechanic];
    await Promise.all(sheets.map((s, n) => assignMechanic(team.garage, s.id, mechanics[n % 2]!.userId!, 'lead')));
    for (const [m, actor] of mechanics.entries()) {
      const titles = (await listAlerts(actor, { limit: 500 })).map((a) => a.title);
      for (const [n, s] of sheets.entries()) expect(titles.includes(`Intervention ${s.number} pour vous`), `${s.number} / ${m}`).toBe(n % 2 === m);
    }
  });

  it('lire ses alertes ne change rien pour les autres comptes', async () => {
    const before = await countUnreadAlerts(team.owner);
    expect(before).toBeGreaterThan(0);
    await markAlertsRead(team.admin, (await listAlerts(team.admin, { limit: 1 }))[0]!.id);
    expect(await countUnreadAlerts(team.admin)).toBe(0);
    expect(await countUnreadAlerts(team.owner)).toBe(before);
  });
});

describe('écrans limités à son travail', () => {
  it('un mécanicien ne voit que les rendez-vous de ses interventions', async () => {
    const startsAt = new Date(Date.now() + 3 * 86_400_000);
    const book = (number: string) => getDb().transaction(async (tx) => {
      const customerId = await createWebCustomer(tx, { name: 'Client RDV', phone: '+24177123123', email: null });
      const [row] = await tx.insert(appointments).values({
        number: `${number}-${tag}`, customerId, contactName: 'Client RDV', contactPhone: '+24177123123', status: 'confirmed', startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), source: 'phone',
      }).returning();
      return row!.id;
    });
    const [mine, unrelated] = [await book('A'), await book('B')];
    const { id } = await openSheet('Client RDV', mine);
    await assignMechanic(team.garage, id, team.mechanic.userId!, 'lead');

    const visible = async (actor: Actor) => (await listAppointments(actor, 'tous')).map((a) => a.id).filter((a) => a === mine || a === unrelated);
    expect(await visible(team.mechanic)).toEqual([mine]);
    expect(await visible(team.otherMechanic)).toEqual([]);
    expect(await visible(team.garage)).toHaveLength(2);
    expect(await getAppointment(team.mechanic, unrelated)).toBeNull();
    expect((await getAppointment(team.mechanic, mine))?.id).toBe(mine);
  });

  it('pastilles du menu : seulement ce que chacun a à traiter', async () => {
    expect(Object.keys(await getNavCounters(team.driver))).toEqual(['myDeliveries']);
    expect(Object.keys(await getNavCounters(team.mechanic))).toEqual(['interventions']);
    expect(Object.keys(await getNavCounters(team.stock))).toEqual(['stock']);
    expect(Object.keys(await getNavCounters(team.accountant))).toEqual([]);
  });
});
